"""Small Unifold HTTP client for the seeder (standard library only).

Humans log in with client "mobile": the response carries a 15-minute access JWT that is sent as a Bearer header.
That path needs neither the Secure session cookie nor the CSRF double-submit token. Agent calls use the gy_pat_
token. Error messages never contain request bodies, so passwords and tokens cannot leak into logs.
"""
from __future__ import annotations

import json
import time
import urllib.error
import urllib.request


class ApiError(Exception):
    def __init__(self, method: str, path: str, status: int, code: str, message: str):
        super().__init__(f"{method} {path} -> HTTP {status} {code}: {message}")
        self.status, self.code = status, code


class UnifoldApi:
    def __init__(self, base_url: str):
        self.base = base_url.rstrip("/")
        self._username = ""
        self._password = ""
        self._access = ""

    def request(self, method: str, path: str, body: dict | None = None, bearer: str | None = None,
                timeout: float = 120.0) -> dict | list | None:
        """Send one JSON request and return the `data` member of the envelope."""
        for attempt in (1, 2):
            token = bearer if bearer is not None else self._access
            headers = {"Accept": "application/json"}
            data = None
            if body is not None:
                data = json.dumps(body).encode("utf-8")
                headers["Content-Type"] = "application/json"
            if token:
                headers["Authorization"] = f"Bearer {token}"
            req = urllib.request.Request(self.base + path, data=data, headers=headers, method=method)
            try:
                with urllib.request.urlopen(req, timeout=timeout) as resp:
                    payload = json.loads(resp.read() or b"{}")
                    return payload.get("data")
            except urllib.error.HTTPError as exc:
                if exc.code == 401 and bearer is None and self._username and attempt == 1 and path != "/api/v1/auth/login":
                    self.login(self._username, self._password)  # the 15-minute access token expired
                    continue
                try:
                    err = json.loads(exc.read() or b"{}").get("error") or {}
                except ValueError:
                    err = {}
                raise ApiError(method, path, exc.code, err.get("code", ""), err.get("message", "")) from None
            except (urllib.error.URLError, OSError) as exc:
                raise ApiError(method, path, 0, "NETWORK", type(exc).__name__) from None
        raise ApiError(method, path, 401, "UNAUTHORIZED", "login retry failed")

    def wait_healthy(self, timeout: float) -> None:
        deadline = time.monotonic() + timeout
        while True:
            try:
                self.request("GET", "/api/v1/system/health", timeout=5)
                return
            except ApiError:
                if time.monotonic() >= deadline:
                    raise ApiError("GET", "/api/v1/system/health", 0, "TIMEOUT",
                                   f"Unifold not healthy after {int(timeout)}s")
                time.sleep(2)

    def login(self, username: str, password: str) -> None:
        self._username, self._password = username, password
        data = self.request("POST", "/api/v1/auth/login",
                            {"username": username, "password": password, "client": "mobile"})
        if not isinstance(data, dict) or not data.get("access_token"):
            raise ApiError("POST", "/api/v1/auth/login", 200, "NO_ACCESS_TOKEN",
                           "login did not return an access token (is TOTP enabled for the judge user?)")
        self._access = data["access_token"]

    def set_locale(self, locale: str) -> None:
        self.request("PATCH", "/api/v1/preferences", {"locale": locale})

    def ack_master_key_backup(self) -> None:
        """Mark the judge master key as backed up, so the web app shows no warning banner."""
        self.request("POST", "/api/v1/system/master-key/ack-backup")

    def list_accounts(self) -> list[dict]:
        return (self.request("GET", "/api/v1/accounts") or {}).get("accounts", [])

    def create_account(self, payload: dict) -> dict:
        return (self.request("POST", "/api/v1/accounts", payload) or {})["account"]

    def sync_account(self, account_id: str) -> dict:
        return self.request("POST", f"/api/v1/accounts/{account_id}/sync", timeout=300) or {}

    def list_folders(self, account_id: str) -> list[dict]:
        return (self.request("GET", f"/api/v1/accounts/{account_id}/folders") or {}).get("folders", [])

    def list_inbox_messages(self, account_id: str) -> list[dict]:
        path = f"/api/v1/messages?account_id={account_id}&folder_role=inbox&limit=100&dedup=false"
        return (self.request("GET", path) or {}).get("messages", [])

    def list_agent_tokens(self) -> list[dict]:
        return (self.request("GET", "/api/v1/agent-tokens") or {}).get("tokens", [])

    def create_agent_token(self, payload: dict) -> dict:
        return self.request("POST", "/api/v1/agent-tokens", payload) or {}

    def list_approvals(self, status: str = "pending") -> list[dict]:
        return (self.request("GET", f"/api/v1/approvals?status={status}&limit=100&offset=0") or {}).get("approvals", [])

    def agent_send(self, agent_token: str, payload: dict) -> dict:
        return self.request("POST", "/api/v1/messages/send", payload, bearer=agent_token) or {}
