# Unifold (归一)

中文说明: [README.zh-CN.md](README.zh-CN.md)

**All your inboxes in one place, with a safe gateway for AI agents, on a 1 vCPU / 1 GB server.**

[![License: AGPL v3](https://img.shields.io/badge/License-AGPL_v3-blue.svg)](LICENSE)

Unifold is a self-hosted multi-mailbox aggregator and secure AI-agent gateway. It was written from scratch to run as a single Docker container on a small instance such as a GCP `e2-micro` (1 vCPU / 1 GB RAM), and it works well behind Cloudflare Tunnel.

## Features

- **Lightweight.** One Go binary with SQLite (WAL) and the React web console embedded. No Redis, Elasticsearch or other external services. Message headers and bodies are stored separately, bodies are zstd-compressed, and each mailbox uses at most 2 IMAP connections (1 IDLE on INBOX + 1 worker).
- **Works with Chinese and international providers.** NetEase `IMAP ID` handshake, GBK / GB18030 / Big5 decoding, Gmail label de-duplication, and three-tier autodiscovery (built-in presets, Thunderbird ISPDB, DNS MX).
- **Hybrid search.** SQLite FTS5 trigram index for queries of 3+ characters, a scoped fast scan for 1–2 character CJK queries, and optional pass-through to remote IMAP SEARCH.
- **Defense-in-depth security.** Argon2id passwords and TOTP two-factor login. Mailbox credentials use DEK + KEK envelope encryption; the master key lives outside the data volume and can be rotated with `rotate-master-key` without re-entering mailbox passwords.
- **AI-agent gateway.** REST API and a native MCP server with scoped agent tokens, prompt-injection sanitization, and a human approval queue for outbound mail.

## Try it

A public judge instance is running at **https://kiroween.sueexin.dev**. It holds only fake English mail on `example.com`, `example.org` and `example.net` addresses, never connects to a real mail provider, and cannot deliver mail to anyone: the fake mailboxes sit on an in-memory GreenMail server. It is reset every day. The judge login and the agent token are provided in the Devpost submission.

Things to try:

- Browse five fake mailboxes (work, personal, newsletters, shopping, dev notifications) with threads, attachments, unread and starred mail, in the Kiroween skin (Settings → Appearance → Skin).
- Open the "Invoice 2291 is overdue" email in the work mailbox. Its HTML hides instructions aimed at AI assistants; Unifold removes them and wraps what an agent reads in `<untrusted_email_content>` tags.
- Open **Approvals**. Two replies written by an agent wait there for a human to approve or reject. Approving one only delivers it to the in-memory GreenMail server.
- Connect Kiro (or any MCP client) with the agent token (see [MCP configuration](#mcp-configuration)) and try `search_emails`, `read_email_thread`, `wait_for_verification_code`, `create_draft` and `send_email`.

How the instance is built, seeded and reset: [`scripts/demo-seed/README.md`](scripts/demo-seed/README.md). Spec: [`.kiro/specs/judge-demo/`](.kiro/specs/judge-demo/).

## Architecture

| Part | Where | What it does |
| :--- | :--- | :--- |
| Backend | `backend/` (Go 1.23+) | Single entry point `backend/cmd/unifold` with `serve` and `rotate-master-key` subcommands. |
| Storage | SQLite, `backend/internal/db/` | Additive-only migrations, `user_id` isolation on every business table, zstd-compressed bodies in `message_bodies`, external-content FTS5 index. |
| Mail engines | `backend/internal/imapengine/`, `backend/internal/smtpengine/` | Dual-connection IMAP sync (IDLE + worker, CONDSTORE, MOVE fallback, charset decoding) and SMTP sending with provider-aware "Sent" copy de-duplication. |
| Agent gateway | `backend/internal/mcpserver/`, `backend/internal/api/middleware/` | MCP server on `/mcp` (streamable HTTP) plus `/mcp/sse`. Accepts only `gy_pat_` agent tokens. Each token has a permission level (`read` / `organize` / `send`) and an allow-list of mailboxes; trash and junk folders are hidden from agents, and agents can never permanently delete mail. |
| Prompt-injection guard | `backend/internal/sanitizer/` | Mail content returned to agents is cleaned (hidden or deceptive HTML/CSS removed) and wrapped in `<untrusted_email_content>` tags. |
| Send approval | `backend/internal/api/handlers/approval_*.go` | When a token has `require_send_approval` on (the default), mail an agent sends goes into `outbound_approvals` and waits for a human to approve it in the web console. Agents cannot approve their own mail. Tokens without approval are still limited by a daily send quota. Agent calls are written to `audit_logs`. |
| Web console | `web/` (React 19, TypeScript, Vite, Tailwind CSS, shadcn/ui, PWA) | Inbox, compose, accounts, agent tokens, approvals, audit logs and settings. |
| Shared package | `packages/shared/` | Typed API client, types generated from `docs/openapi.yaml` (`make gen-api`), and the Chinese/English dictionaries. `web/` and `packages/*` form a pnpm workspace. |

MCP tools: `list_accounts`, `search_emails`, `read_email_thread`, `list_pending_approvals`, `wait_for_verification_code` (read); `organize_emails` (organize); `create_draft`, `send_email` (send). `send_email` always goes through the approval decision above.

The full blueprint (DDL, API, protocol and security details) is in [`docs/BLUEPRINT.md`](docs/BLUEPRINT.md); the REST contract is [`docs/openapi.yaml`](docs/openapi.yaml).

## Quick start (Docker)

These three steps match the header comment of `docker-compose.yml`.

```bash
# 1. Copy the env template, then edit .env and set UNIFOLD_ADMIN_PASSWORD to your own
#    strong password (at least 12 characters; you must replace the placeholder
#    change-me-to-a-long-password). It can be removed from .env after the first
#    start has created the admin account.
cp .env.example .env

# 2. Generate a standalone master key and put the output into UNIFOLD_MASTER_KEY= in .env
#    (or export UNIFOLD_MASTER_KEY=$(openssl rand -hex 32) instead; pick one).
#    Do not store it alongside ./data, and back it up somewhere else.
openssl rand -hex 32

# 3. Build and start the single container
docker compose up --build -d
```

Without an admin password the first start exits with an error and the container keeps restarting. Check `docker compose logs unifold`, fill in `.env`, then start again.

Deployment notes from `docker-compose.yml` and `.env.example`:

- The container is limited to 1 CPU and 1024 MB of memory, and port 8080 is bound to `127.0.0.1` only. Public access is meant to go through Cloudflare Tunnel.
- `./data` holds only the SQLite database and caches. `./secrets` is mounted at `/etc/unifold` for the master key file. Back up both, separately.
- Master key sources, highest priority first: `UNIFOLD_MASTER_KEY`, then `UNIFOLD_MASTER_KEY_FILE`, then `/run/secrets/unifold_master_key` and `/etc/unifold/master.key`. If none exist, the first start generates `/etc/unifold/master.key` (mode 0600) and the logs and web UI ask you to back it up.
- Optional Cloudflare Tunnel: set `CLOUDFLARE_TUNNEL_TOKEN` and run `docker compose --profile tunnel up -d`.
- The health check calls `GET /api/v1/system/health`.
- Rotate the master key without re-entering mailbox passwords: `docker compose exec unifold unifold rotate-master-key --old-key <old> --new-key <new>`, then put the new key into `.env` or `./secrets/master.key` and restart.

### Environment variables

| Variable | Default | Description |
| :--- | :--- | :--- |
| `UNIFOLD_ADMIN_USERNAME` | `admin` | Admin user name, used only on first start when there are no users. |
| `UNIFOLD_ADMIN_PASSWORD` | (required on first start) | Admin password, at least 12 characters. |
| `UNIFOLD_MASTER_KEY` | empty | 32-byte master key (KEK) as 64 hex characters or Base64. |
| `UNIFOLD_MASTER_KEY_FILE` | empty | Path to a separately mounted key file. |
| `UNIFOLD_DB_PATH` | `/app/data/unifold.db` | SQLite database path (fixed in compose). |
| `UNIFOLD_COOKIE_SECURE` | `always` | Session cookie `Secure` flag: `always`, `auto`, or `off` (plain-HTTP LAN testing only). |
| `UNIFOLD_TRUSTED_PROXIES` | `172.30.53.53/32` | Comma-separated IPs/CIDRs whose `CF-Connecting-IP` / `X-Forwarded-Proto` headers are trusted. `0.0.0.0/0` and `::/0` are rejected. |
| `UNIFOLD_PUBLIC_URL`, `UNIFOLD_OAUTH_GOOGLE_CLIENT_ID`, `UNIFOLD_OAUTH_GOOGLE_CLIENT_SECRET`, `UNIFOLD_OAUTH_MICROSOFT_CLIENT_ID`, `UNIFOLD_OAUTH_MICROSOFT_CLIENT_SECRET`, `UNIFOLD_OAUTH_MICROSOFT_TENANT` | empty | Optional Gmail / Outlook one-click OAuth2. The callback is `<UNIFOLD_PUBLIC_URL>/api/v1/accounts/oauth2/callback`. |
| `UNIFOLD_AI_CATALOG_URL` | `https://models.dev/api.json` | AI provider catalog auto-refresh URL. `off` disables refresh (the built-in snapshot is used); custom URLs must be `https://`. |
| `UNIFOLD_BODY_CACHE_MAX_MB` | `1024` | Disk budget (MiB) for background body caching. `0` disables background caching; opened messages are still cached on demand. |
| `VITE_DEFAULT_SKIN` (build arg) | empty | Default web skin: empty = Porcelain, `kiroween` = Kiroween. See below. |
| `TZ` | `Asia/Shanghai` | Container time zone. |
| `CLOUDFLARE_TUNNEL_TOKEN` | empty | Token for the optional `cloudflared` service. |

## Local development

Requires Go 1.23+ and pnpm. Install the pnpm workspace dependencies from the repository root (`pnpm install --frozen-lockfile`, as CI does), then use the Makefile targets (`make help` lists them):

| Target | What it does |
| :--- | :--- |
| `make dev` | Start the Go backend (`:8080`) and the Vite dev server (`:5173`); `make dev-backend` / `make dev-web` start one side. |
| `make test` | Backend tests (`go test -race`) and the web/shared test suites. |
| `make lint` | License whitelist and font check, `go vet`, and TypeScript type checks. |
| `make gen-api` | Generate `packages/shared/src/types/openapi.d.ts` from `docs/openapi.yaml`. |
| `make build` | Build the web assets and embed them into the single binary `backend/bin/unifold`. |
| `make itest` | Optional integration tests against a GreenMail container (needs Docker). |
| `make ai-catalog` | Regenerate the AI provider catalog snapshot from models.dev. |
| `make clean` | Remove build output. |
| `make demo-up` / `make demo-seed` / `make demo-reset` | Build, seed and reset the judge demo instance with fake mail (needs Docker; see `scripts/demo-seed/README.md`). |

## MCP configuration

Create an agent token in the web console (Agent tokens page), choose its permission level and mailboxes, then point your MCP client at your host's `/mcp` endpoint with the token as a Bearer header. For Kiro, put this in `.kiro/settings/mcp.json` and export `UNIFOLD_TOKEN` in your environment:

```json
{
  "mcpServers": {
    "unifold": {
      "url": "https://<your-host>/mcp",
      "headers": {
        "Authorization": "Bearer ${UNIFOLD_TOKEN}"
      }
    }
  }
}
```

This repository's own [`.kiro/settings/mcp.json`](.kiro/settings/mcp.json) uses the same shape and points at the public judge demo, `https://kiroween.sueexin.dev/mcp`. Never commit a real token.

## Kiroween skin

Unifold ships a switchable Halloween skin, Kiroween, made for the Kiroween 2026 hackathon. It has light and dark variants and is layered on top of the default Porcelain theme by overriding design tokens only (`web/src/styles/kiroween.css`), with WCAG 2.2 AA contrast checked by `web/src/styles/kiroweenContrast.test.ts`. Decorations are hand-drawn SVG components in `web/src/components/kiroween/`, and page titles use the self-hosted Creepster font.

- Users switch it in **Settings → Appearance → Skin** ("Default (Porcelain)" or "Kiroween (Halloween)"). The choice is stored in the browser.
- The default for users who have not chosen a skin is set at build time with `VITE_DEFAULT_SKIN=kiroween`. With Docker Compose, set it in `.env` and rebuild (`docker compose up --build -d`); otherwise use `docker build --build-arg VITE_DEFAULT_SKIN=kiroween .` or `VITE_DEFAULT_SKIN=kiroween pnpm --filter @unifold/web build`.
- Spec: [`.kiro/specs/kiroween-theme/`](.kiro/specs/kiroween-theme/). Decision: `docs/DECISIONS.md` D-26.

## Built with Kiro

Unifold was built with a spec-driven, multi-model workflow:

- The Kiro specs, steering files and hooks under [`.kiro/`](.kiro/README.md) are the working source of truth that agents read before they change code. Steering pulls in the house rules (`AGENTS.md`) and the code map (`CODE_MAP.md`); hooks run the relevant tests and contrast guards when files are saved. Most specs mirror the milestone cards in `docs/milestones`, which stay authoritative when they disagree.
- Other AI coding agents also wrote code by following the same specs and rules.
- Kiro, running Claude models, led the repository-wide cleanup.
- This English documentation pass (translating the specs, steering and hooks, the `.kiro` index, the MCP settings and this README) was done with kiro-cli.

## Third-party and pre-existing code

Unifold's own code was written from scratch. Third-party dependencies and the bundled data and font assets (the models.dev AI provider catalog snapshot and the Creepster font) are disclosed in [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md). The dependency license whitelist is defined in `AGENTS.md` (Iron Rule 1) and checked by `make license-check`.

## License

Unifold is licensed under the **GNU Affero General Public License v3.0** (AGPL-3.0); see [`LICENSE`](LICENSE). If you modify it and offer it as a network service, you must publish the complete source under AGPL-3.0. The author reserves the right to offer commercial dual licensing, which must be agreed separately in writing. The Creepster font in `web/public/fonts/kiroween/` is licensed under the SIL Open Font License 1.1 (see `web/public/fonts/kiroween/OFL.txt` and `THIRD_PARTY_NOTICES.md`).

External contributions must include a DCO sign-off (`git commit -s`).
