"""Load, validate and build the judge-demo fixtures.

Fixtures are data (`fixtures/*.json`, `fixtures/html/*.html`). This module turns them into RFC 5322 messages with
correct Message-ID / In-Reply-To / References chains and dates relative to the seeding time.
"""
from __future__ import annotations

import email.policy
import email.utils
import json
import re
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from email.message import EmailMessage
from pathlib import Path

from demo_attachments import build_attachment

FIXTURE_DIR = Path(__file__).resolve().parent / "fixtures"
AGO_PATTERN = re.compile(r"^(?:(\d+)d)?(?:(\d+)h)?(?:(\d+)m)?$")
FLAG_NAMES = {"seen": "\\Seen", "flagged": "\\Flagged", "answered": "\\Answered"}
ADDRESS_PATTERN = re.compile(r"[A-Za-z0-9._%+-]+@([A-Za-z0-9.-]+\.[A-Za-z]{2,})")
CODE_PATTERN = re.compile(r"\b\d{6}\b")


class FixtureError(Exception):
    """Raised when the fixture files break a rule of the judge demo."""


@dataclass
class Mailbox:
    key: str
    email: str
    display_name: str
    color: str
    folders: list[str]


@dataclass
class Fixture:
    id: str
    mailbox: str
    folder: str
    sender: str
    to: list[str]
    cc: list[str]
    subject: str
    ago: timedelta
    flags: list[str]
    body: str
    html: str | None = None
    thread: str | None = None
    reply_to: str | None = None
    attachments: list[dict] = field(default_factory=list)
    tags: list[str] = field(default_factory=list)


@dataclass
class Fixtures:
    mailboxes: list[Mailbox]
    messages: list[Fixture]
    agent_replies: list[dict]
    allowed_domains: list[str]

    def mailbox(self, key: str) -> Mailbox:
        for box in self.mailboxes:
            if box.key == key:
                return box
        raise FixtureError(f"unknown mailbox key {key!r}")

    def by_id(self) -> dict[str, Fixture]:
        return {fx.id: fx for fx in self.messages}


def parse_ago(text: str) -> timedelta:
    match = AGO_PATTERN.match(text or "")
    if not text or not match:
        raise FixtureError(f"bad 'ago' value {text!r}; use forms like 19d4h, 2h30m or 4m")
    days, hours, minutes = (int(part or 0) for part in match.groups())
    return timedelta(days=days, hours=hours, minutes=minutes)


def _lines(value) -> str:
    return "\n".join(value) if isinstance(value, list) else str(value)


def load_fixtures(root: Path = FIXTURE_DIR) -> Fixtures:
    config = json.loads((root / "mailboxes.json").read_text(encoding="utf-8"))
    boxes = [Mailbox(b["key"], b["email"], b["display_name"], b["color"], list(b["folders"]))
             for b in config["mailboxes"]]
    messages: list[Fixture] = []
    for path in sorted((root / "messages").glob("*.json")):
        data = json.loads(path.read_text(encoding="utf-8"))
        for raw in data["messages"]:
            html = None
            if raw.get("html_file"):
                html = (root / "html" / raw["html_file"]).read_text(encoding="utf-8")
            messages.append(Fixture(
                id=raw["id"], mailbox=data["mailbox"], folder=raw["folder"], sender=raw["from"],
                to=list(raw.get("to", [])), cc=list(raw.get("cc", [])), subject=raw["subject"],
                ago=parse_ago(raw["ago"]), flags=list(raw.get("flags", [])), body=_lines(raw["body"]),
                html=html, thread=raw.get("thread"), reply_to=raw.get("reply_to"),
                attachments=list(raw.get("attachments", [])), tags=list(raw.get("tags", []))))
    replies = [dict(r, body=_lines(r["body"])) for r in config.get("agent_replies", [])]
    return Fixtures(boxes, messages, replies, list(config["allowed_domains"]))


def message_id_of(fx: Fixture) -> str:
    domain = email.utils.parseaddr(fx.sender)[1].rsplit("@", 1)[-1]
    return f"<{fx.id}@fixtures.{domain}>"


def _references(fx: Fixture, by_id: dict[str, Fixture]) -> list[str]:
    chain: list[str] = []
    parent = by_id.get(fx.reply_to) if fx.reply_to else None
    while parent is not None:
        chain.append(message_id_of(parent))
        parent = by_id.get(parent.reply_to) if parent.reply_to else None
    return list(reversed(chain))


def wire_flags(fx: Fixture) -> str | None:
    names = [FLAG_NAMES[f] for f in fx.flags]
    if fx.folder.lower() == "sent" and "\\Seen" not in names:
        names.append("\\Seen")
    return "(" + " ".join(names) + ")" if names else None


def build_message(fx: Fixture, fixtures: Fixtures, now: datetime) -> tuple[bytes, datetime]:
    """Return (RFC 5322 bytes with CRLF line ends, delivery time) for one fixture."""
    when = now - fx.ago
    msg = EmailMessage()
    msg["Date"] = email.utils.format_datetime(when)
    msg["From"] = fx.sender
    msg["To"] = ", ".join(fx.to)
    if fx.cc:
        msg["Cc"] = ", ".join(fx.cc)
    msg["Subject"] = fx.subject
    msg["Message-ID"] = message_id_of(fx)
    refs = _references(fx, fixtures.by_id())
    if refs:
        msg["In-Reply-To"] = refs[-1]
        msg["References"] = " ".join(refs)
    msg.set_content(fx.body + "\n")
    if fx.html:
        msg.add_alternative(fx.html, subtype="html")
    for att in fx.attachments:
        content_type, data = build_attachment(att["kind"], att["filename"])
        maintype, subtype = content_type.split("/", 1)
        msg.add_attachment(data, maintype=maintype, subtype=subtype, filename=att["filename"])
    return msg.as_bytes(policy=email.policy.SMTP), when


def check_fixtures(fixtures: Fixtures) -> list[str]:
    """Return a list of rule violations (empty means the fixtures are valid)."""
    errors: list[str] = []
    ids = [fx.id for fx in fixtures.messages]
    if len(ids) != len(set(ids)):
        errors.append("duplicate fixture ids")
    if not 4 <= len(fixtures.mailboxes) <= 5:
        errors.append(f"need 4-5 mailboxes, found {len(fixtures.mailboxes)}")
    if not 40 <= len(fixtures.messages) <= 60:
        errors.append(f"need 40-60 messages, found {len(fixtures.messages)}")
    by_id = fixtures.by_id()
    boxes = {b.key: b for b in fixtures.mailboxes}
    allowed = {d.lower() for d in fixtures.allowed_domains}

    def domain_ok(domain: str) -> bool:
        domain = domain.lower()
        return any(domain == a or domain.endswith("." + a) for a in allowed)

    def scan(label: str, text: str) -> None:
        for match in ADDRESS_PATTERN.finditer(text):
            if not domain_ok(match.group(1)):
                errors.append(f"{label}: address on a non-example domain: {match.group(0)}")

    threads: dict[str, list[Fixture]] = {}
    for box in fixtures.mailboxes:
        scan(f"mailbox {box.key}", box.email)
    for fx in fixtures.messages:
        box = boxes.get(fx.mailbox)
        if box is None:
            errors.append(f"{fx.id}: unknown mailbox {fx.mailbox!r}")
            continue
        if fx.folder != "INBOX" and fx.folder not in box.folders:
            errors.append(f"{fx.id}: folder {fx.folder!r} is not declared for mailbox {fx.mailbox}")
        for text in [fx.sender, *fx.to, *fx.cc, fx.body, fx.html or ""]:
            scan(fx.id, text)
        if fx.reply_to and fx.reply_to not in by_id:
            errors.append(f"{fx.id}: reply_to {fx.reply_to!r} does not exist")
        if fx.reply_to and by_id.get(fx.reply_to) and by_id[fx.reply_to].thread != fx.thread:
            errors.append(f"{fx.id}: reply_to is in another thread")
        if fx.thread:
            threads.setdefault(fx.thread, []).append(fx)
        if fx.ago > timedelta(days=21, hours=12):
            errors.append(f"{fx.id}: older than three weeks")
        for att in fx.attachments:
            try:
                build_attachment(att["kind"], att["filename"])
            except (KeyError, ValueError) as exc:
                errors.append(f"{fx.id}: bad attachment: {exc}")
    multi = {name: items for name, items in threads.items() if len(items) >= 2}
    if not 8 <= len(multi) <= 10:
        errors.append(f"need 8-10 multi-message threads, found {len(multi)}")
    for name, items in multi.items():
        roots = [fx for fx in items if not fx.reply_to]
        if len(roots) != 1:
            errors.append(f"thread {name}: expected one root message, found {len(roots)}")
    if not 2 <= sum(len(fx.attachments) for fx in fixtures.messages) <= 3:
        errors.append("need 2-3 attachments")
    if sum(1 for fx in fixtures.messages if fx.html and fx.folder == "INBOX" and "newsletters" == fx.mailbox) < 2:
        errors.append("need at least two HTML newsletters")
    codes = [fx for fx in fixtures.messages if "verification-code" in fx.tags]
    if not 2 <= len(codes) <= 3:
        errors.append(f"need 2-3 verification-code messages, found {len(codes)}")
    for fx in codes:
        if fx.ago > timedelta(minutes=30) or not CODE_PATTERN.search(fx.subject + fx.body):
            errors.append(f"{fx.id}: verification code must be fresh (<=30m) and contain a 6-digit code")
    if not any("seen" not in fx.flags and fx.folder == "INBOX" for fx in fixtures.messages):
        errors.append("need unread messages")
    if not any("flagged" in fx.flags for fx in fixtures.messages):
        errors.append("need flagged messages")
    if not 1 <= len(fixtures.agent_replies) <= 2:
        errors.append("need 1-2 agent replies")
    for reply in fixtures.agent_replies:
        target = by_id.get(reply["reply_to_fixture_id"])
        if target is None or target.folder != "INBOX" or target.mailbox != reply["mailbox"]:
            errors.append(f"agent reply to {reply['reply_to_fixture_id']!r} must target an INBOX message of {reply['mailbox']}")
        scan("agent reply", reply["body"])
    return errors


def summary(fixtures: Fixtures) -> str:
    threads = {fx.thread for fx in fixtures.messages if fx.thread}
    multi = sum(1 for t in threads if sum(1 for fx in fixtures.messages if fx.thread == t) >= 2)
    return (f"{len(fixtures.mailboxes)} mailboxes, {len(fixtures.messages)} messages, "
            f"{multi} multi-message threads, {len(fixtures.agent_replies)} pending agent replies")
