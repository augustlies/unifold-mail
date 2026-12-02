#!/usr/bin/env python3
"""Seed the Unifold judge instance with fake English mail (standard library only).

Steps: validate fixtures -> wait for GreenMail and Unifold -> APPEND fixtures over IMAP -> log in as the judge user ->
set the language -> add and sync every mailbox -> create (and pin) the judge agent token -> queue pending agent replies.

Run `python3 seed.py --check-fixtures` to validate the fixtures without touching any server.
Secrets (passwords, tokens) are read from the environment and never printed.
"""
from __future__ import annotations

import argparse
import os
import sys
import time
from collections import Counter
from dataclasses import dataclass
from datetime import datetime, timezone

import demo_greenmail as greenmail
import demo_token_pin as token_pin
from demo_fixtures import FixtureError, Fixtures, build_message, check_fixtures, load_fixtures, summary, wire_flags, message_id_of
from demo_unifold_api import ApiError, UnifoldApi

TOKEN_NAME = "Kiroween judge (read + send, approval required)"
LOCALE = "en-US"


@dataclass
class Config:
    unifold_url: str
    mail_host: str
    imap_port: int
    smtp_port: int
    admin_user: str
    admin_password: str
    mailbox_password: str
    demo_token: str
    db_path: str
    token_file: str

    @staticmethod
    def from_env() -> "Config":
        env = os.environ.get
        return Config(
            unifold_url=env("SEED_UNIFOLD_URL", "http://localhost:8080"),
            mail_host=env("SEED_MAIL_HOST", "localhost"),
            imap_port=int(env("SEED_IMAP_PORT", "3143")),
            smtp_port=int(env("SEED_SMTP_PORT", "3025")),
            admin_user=env("UNIFOLD_ADMIN_USERNAME", "judge"),
            admin_password=env("UNIFOLD_ADMIN_PASSWORD", ""),
            mailbox_password=env("GREENMAIL_PASSWORD", ""),
            demo_token=env("DEMO_AGENT_TOKEN", "").strip(),
            db_path=env("SEED_DB_PATH", "/data/unifold.db"),
            token_file=env("SEED_TOKEN_FILE", "/data/.judge-agent-token"))

    def require_secrets(self) -> None:
        missing = [name for name, value in (("UNIFOLD_ADMIN_PASSWORD", self.admin_password),
                                            ("GREENMAIL_PASSWORD", self.mailbox_password)) if not value]
        if missing:
            raise SystemExit(f"seed: missing required environment variable(s): {', '.join(missing)}")
        if self.demo_token:
            token_pin.validate_token(self.demo_token)


def log(message: str) -> None:
    print(f"seed: {message}", flush=True)


def seed_greenmail(cfg: Config, fixtures: Fixtures, now: datetime) -> None:
    """APPEND every fixture into its GreenMail mailbox and folder (oldest first, so UIDs follow time)."""
    for box in fixtures.mailboxes:
        client = greenmail.connect(cfg.mail_host, cfg.imap_port, box.email, cfg.mailbox_password)
        try:
            greenmail.ensure_folders(client, box.folders)
            own = [fx for fx in fixtures.messages if fx.mailbox == box.key]
            expected = Counter(fx.folder for fx in own)
            have = {folder: greenmail.message_count(client, folder) for folder in expected}
            if all(have[f] == expected[f] for f in expected):
                log(f"{box.email}: mail already present, skipping")
                continue
            if any(have.values()):
                raise greenmail.GreenMailError(
                    f"{box.email} is partly filled ({have}); run scripts/demo-seed/reset.sh to start clean")
            for fx in sorted(own, key=lambda f: f.ago, reverse=True):
                raw, when = build_message(fx, fixtures, now)
                greenmail.append(client, fx.folder, raw, wire_flags(fx), when)
            log(f"{box.email}: appended {len(own)} messages")
        finally:
            try:
                client.logout()
            except Exception:  # noqa: BLE001 - best-effort close
                pass


def ensure_accounts(api: UnifoldApi, cfg: Config, fixtures: Fixtures) -> dict[str, str]:
    """Return {mailbox key: account id}, creating the accounts that do not exist yet."""
    existing = {a["email_address"].lower(): a["id"] for a in api.list_accounts()}
    ids: dict[str, str] = {}
    for box in fixtures.mailboxes:
        account_id = existing.get(box.email.lower())
        if account_id is None:
            account = api.create_account({
                "email_address": box.email, "display_name": box.display_name, "color": box.color,
                "provider_code": "custom", "credential": cfg.mailbox_password, "sync_days": 30,
                "imap": {"host": cfg.mail_host, "port": cfg.imap_port, "security": "none"},
                "smtp": {"host": cfg.mail_host, "port": cfg.smtp_port, "security": "none"},
            })
            account_id = account["id"]
            log(f"{box.email}: mailbox added")
        ids[box.key] = account_id
    return ids


def sync_and_verify(api: UnifoldApi, fixtures: Fixtures, ids: dict[str, str]) -> None:
    for box in fixtures.mailboxes:
        want = sum(1 for fx in fixtures.messages if fx.mailbox == box.key)
        got = 0
        for attempt in range(1, 7):
            try:
                api.sync_account(ids[box.key])
            except ApiError as exc:
                log(f"{box.email}: sync attempt {attempt} failed ({exc.code or exc.status}); retrying")
            got = sum(f.get("total_count", 0) for f in api.list_folders(ids[box.key]))
            if got >= want:
                break
            time.sleep(3)
        if got != want:
            raise SystemExit(f"seed: {box.email} has {got} synced messages, expected {want}")
        log(f"{box.email}: synced {got} messages")


def read_token_file(path: str) -> str:
    try:
        with open(path, encoding="utf-8") as handle:
            return handle.read().strip()
    except OSError:
        return ""


def write_token_file(path: str, token: str) -> None:
    descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(descriptor, "w", encoding="utf-8") as handle:
        handle.write(token + "\n")
    os.chmod(path, 0o600)


def ensure_agent_token(api: UnifoldApi, cfg: Config, ids: dict[str, str]) -> str:
    """Return the plaintext judge token that is valid after this run."""
    user_id = None
    live = [t for t in api.list_agent_tokens() if t["name"] == TOKEN_NAME and not t.get("revoked_at")]
    if live:
        row = live[0]
        user_id = row["user_id"]
        if cfg.demo_token:
            token_pin.pin_token(cfg.db_path, user_id, row["id"], cfg.demo_token)
            log("judge agent token already exists; re-pinned DEMO_AGENT_TOKEN")
            return cfg.demo_token
        saved = read_token_file(cfg.token_file)
        if saved.startswith(row["token_prefix"]):
            log(f"judge agent token already exists (plaintext in {cfg.token_file})")
            return saved
        raise SystemExit("seed: a judge token exists but its plaintext is unknown; run reset.sh or set DEMO_AGENT_TOKEN")
    created = api.create_agent_token({
        "name": TOKEN_NAME, "permission_level": "send", "allowed_account_ids": list(ids.values()),
        "require_send_approval": True, "daily_send_limit": 20})
    plaintext = created["token"]
    if cfg.demo_token:
        token_pin.pin_token(cfg.db_path, created["user_id"], created["id"], cfg.demo_token)
        log("created the judge agent token and pinned DEMO_AGENT_TOKEN to it")
        return cfg.demo_token
    write_token_file(cfg.token_file, plaintext)
    log(f"created the judge agent token; plaintext written to {cfg.token_file} (mode 0600)")
    return plaintext


def queue_agent_replies(api: UnifoldApi, fixtures: Fixtures, ids: dict[str, str], token: str) -> None:
    """Send the agent-authored replies through the normal agent endpoint: they land as pending approvals."""
    pending = {(a["from_account_id"], a["subject"]) for a in api.list_approvals("pending")}
    by_id = fixtures.by_id()
    inbox_cache: dict[str, list[dict]] = {}
    for reply in fixtures.agent_replies:
        account_id = ids[reply["mailbox"]]
        if (account_id, reply["subject"]) in pending:
            log(f"approval already pending: {reply['subject']}")
            continue
        inbox = inbox_cache.setdefault(account_id, api.list_inbox_messages(account_id))
        wanted = message_id_of(by_id[reply["reply_to_fixture_id"]]).strip("<>").lower()
        target = next((m for m in inbox if m.get("message_id", "").strip("<>").lower() == wanted), None)
        if target is None:
            raise SystemExit(f"seed: message {reply['reply_to_fixture_id']} not found in the synced inbox")
        result = api.agent_send(token, {
            "account_id": account_id, "in_reply_to_message_id": target["id"],
            "to": [target["from_address"]], "subject": reply["subject"], "body_text": reply["body"]})
        if result.get("status") != "pending_approval":
            raise SystemExit(f"seed: agent send was not queued for approval (status {result.get('status')!r})")
        log(f"queued pending approval: {reply['subject']}")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--check-fixtures", action="store_true", help="validate the fixtures and exit")
    args = parser.parse_args()

    try:
        fixtures = load_fixtures()
    except (OSError, KeyError, ValueError, FixtureError) as exc:
        print(f"seed: cannot load fixtures: {type(exc).__name__}: {exc}", file=sys.stderr)
        return 2
    errors = check_fixtures(fixtures)
    if errors:
        print("seed: fixture check failed:\n  - " + "\n  - ".join(errors), file=sys.stderr)
        return 2
    log(f"fixtures ok: {summary(fixtures)}")
    if args.check_fixtures:
        return 0

    cfg = Config.from_env()
    cfg.require_secrets()
    now = datetime.now(timezone.utc).replace(microsecond=0)
    try:
        greenmail.wait_for_port(cfg.mail_host, cfg.imap_port, 120, "GreenMail IMAP")
        greenmail.wait_for_port(cfg.mail_host, cfg.smtp_port, 120, "GreenMail SMTP")
        api = UnifoldApi(cfg.unifold_url)
        api.wait_healthy(180)
        seed_greenmail(cfg, fixtures, now)
        api.login(cfg.admin_user, cfg.admin_password)
        api.set_locale(LOCALE)
        # The judge key is provisioned before start, so the banner would otherwise show on every page.
        api.ack_master_key_backup()
        ids = ensure_accounts(api, cfg, fixtures)
        sync_and_verify(api, fixtures, ids)
        token = ensure_agent_token(api, cfg, ids)
        queue_agent_replies(api, fixtures, ids, token)
    except (ApiError, greenmail.GreenMailError, token_pin.PinError) as exc:
        print(f"seed: FAILED: {exc}", file=sys.stderr)
        return 1
    log("done")
    return 0


if __name__ == "__main__":
    sys.exit(main())
