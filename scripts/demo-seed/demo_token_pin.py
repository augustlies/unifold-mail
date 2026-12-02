"""Make a chosen plaintext agent token valid for an existing token row.

Unifold stores only the first 12 characters (token_prefix) and the SHA-256 hex digest (token_hash) of a token. The
judge token is handed out once, so it has to survive the daily reset: after the API created the row (with a random
plaintext), this module rewrites those two columns to match DEMO_AGENT_TOKEN. See .kiro/specs/judge-demo/design.md.
"""
from __future__ import annotations

import hashlib
import re
import sqlite3

TOKEN_PATTERN = re.compile(r"^gy_pat_[0-9A-Za-z]{32}$")
PREFIX_LENGTH = 12


class PinError(Exception):
    pass


def validate_token(token: str) -> None:
    if not TOKEN_PATTERN.match(token):
        raise PinError("DEMO_AGENT_TOKEN must look like gy_pat_ followed by 32 letters or digits")


def pin_token(db_path: str, user_id: str, token_id: str, plaintext: str) -> None:
    validate_token(plaintext)
    digest = hashlib.sha256(plaintext.encode("utf-8")).hexdigest()
    conn = sqlite3.connect(db_path, timeout=30)
    try:
        conn.execute("PRAGMA busy_timeout = 30000")
        cur = conn.execute(
            "UPDATE agent_tokens SET token_prefix = ?, token_hash = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL",
            (plaintext[:PREFIX_LENGTH], digest, token_id, user_id))
        conn.commit()
    except sqlite3.Error as exc:
        raise PinError(f"could not update agent_tokens ({type(exc).__name__}); is the data directory mounted at "
                       f"{db_path!r}?") from None
    finally:
        conn.close()
    if cur.rowcount != 1:
        raise PinError(f"expected to update exactly one agent token row, updated {cur.rowcount}")
