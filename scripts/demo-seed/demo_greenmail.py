"""GreenMail side of the seeder: wait for the ports, create folders, APPEND fixture messages over IMAP."""
from __future__ import annotations

import imaplib
import socket
import time
from datetime import datetime


class GreenMailError(Exception):
    pass


def wait_for_port(host: str, port: int, timeout: float, label: str) -> None:
    deadline = time.monotonic() + timeout
    while True:
        try:
            with socket.create_connection((host, port), timeout=2):
                return
        except OSError:
            if time.monotonic() >= deadline:
                raise GreenMailError(f"{label} did not open {host}:{port} within {int(timeout)}s")
            time.sleep(1)


def connect(host: str, port: int, user: str, password: str) -> imaplib.IMAP4:
    try:
        client = imaplib.IMAP4(host, port, timeout=30)
        client.login(user, password)
    except (imaplib.IMAP4.error, OSError) as exc:
        raise GreenMailError(
            f"IMAP login failed for {user} on {host}:{port} ({type(exc).__name__}); "
            "check GREENMAIL_PASSWORD and the greenmail.users list in compose.judge.yml") from None
    return client


def ensure_folders(client: imaplib.IMAP4, names: list[str]) -> None:
    status, listing = client.list()
    existing = " ".join(item.decode("utf-8", "replace") for item in (listing or []) if item)
    for name in names:
        if name.upper() == "INBOX" or f'"{name}"' in existing or existing.endswith(f" {name}"):
            continue
        status, data = client.create(name)
        if status != "OK" and b"ALREADYEXISTS" not in b" ".join(d for d in data if d):
            raise GreenMailError(f"could not create IMAP folder {name!r}: {data!r}")


def message_count(client: imaplib.IMAP4, folder: str) -> int:
    status, data = client.status(f'"{folder}"', "(MESSAGES)")
    if status != "OK" or not data or not data[0]:
        raise GreenMailError(f"STATUS failed for folder {folder!r}")
    text = data[0].decode() if isinstance(data[0], bytes) else str(data[0])
    return int(text.rsplit("MESSAGES", 1)[1].strip(" )"))


def append(client: imaplib.IMAP4, folder: str, raw: bytes, flags: str | None, when: datetime) -> None:
    status, data = client.append(f'"{folder}"', flags, imaplib.Time2Internaldate(when), raw)
    if status != "OK":
        raise GreenMailError(f"APPEND to {folder!r} failed: {data!r}")
