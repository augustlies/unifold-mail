# Judge demo instance

Tooling for a separate public Unifold instance (https://kiroween.sueexin.dev) that Kiroween 2026 judges can try. The instance holds **fake English mail only**, never touches a real mailbox, cannot deliver mail to anyone, and is wiped and reseeded daily. Spec: [`.kiro/specs/judge-demo/`](../../.kiro/specs/judge-demo/).

## What is in this directory

| File | Purpose |
| :--- | :--- |
| `compose.judge.yml` | Compose project `unifold-judge`: `unifold`, `greenmail` and the one-shot `seed` service (profile `seed`). |
| `judge.env.example` | Placeholders for every setting. Copy to `judge.env` (git-ignored). |
| `seed.py` | Seeder (Python standard library only). `--check-fixtures` validates the fixtures without any server. |
| `demo_fixtures.py`, `demo_attachments.py` | Fixture loading, validation and RFC 5322 building, plus generated PDF, CSV and PNG attachments. |
| `demo_greenmail.py`, `demo_unifold_api.py`, `demo_token_pin.py` | IMAP `APPEND`, Unifold HTTP client, and the stable-token step. |
| `fixtures/` | Data only: `mailboxes.json`, `messages/*.json` (one file per mailbox) and `html/*.html`. |
| `reset.sh` | Full reset (also the first-time setup with `--init`). Suitable for cron. |

Root Makefile targets: `make demo-up`, `make demo-seed`, `make demo-reset`.

## What gets seeded

- Five mailboxes: work, personal, newsletters, shopping and dev notifications, all on `example.com`, `example.org` or `example.net`.
- 53 messages dated over the last three weeks, nine multi-message threads with correct `Message-ID` / `In-Reply-To` / `References`, unread and flagged mail, three small attachments (PDF, CSV, PNG), three HTML newsletters and custom folders (`Projects`, `Receipts`).
- Three verification-code emails dated 4, 9 and 14 minutes before seeding ("Your sign-in code is 482913"). The MCP tool `wait_for_verification_code` only looks back five minutes by default, so pass its `since` argument (a Unix timestamp from earlier today) to find them. The web "Verification codes" view lists the last 24 hours.
- An invoice email whose HTML hides instructions aimed at AI assistants, to show the prompt-injection guard.
- Two replies written by the judge agent token that wait in the approval queue as `pending`. They are created through the normal agent endpoint `POST /api/v1/messages/send`, so they go through the same approval gate as any agent mail.
- The judge user's language is set to `en-US`, the web build defaults to the English UI (`VITE_DEFAULT_LOCALE=en-US`, so first-time visitors and the login page are English) and to the Kiroween skin.
- The master key backup is acknowledged through `POST /api/v1/system/master-key/ack-backup` during seeding, so the red "back up your key" banner does not show on any page.

## Safety model

- **GreenMail never relays.** It keeps mail in memory and delivers only to mailboxes inside itself. Approving an agent reply writes the message into GreenMail (the recipient gets an auto-created in-memory mailbox) and nowhere else. Restarting the container wipes all mail.
- **No GreenMail port is published.** GreenMail shares Unifold's network namespace (`network_mode: service:unifold`) and listens on `127.0.0.1` only, so only Unifold and the seeder can reach it. This is needed because Unifold's SMTP engine always authenticates with PLAIN, and its SMTP library refuses that over an unencrypted connection unless the host is literally `localhost`. The demo mailboxes therefore use host `localhost`, security `none`. No production code is changed.
- **No OAuth.** No `UNIFOLD_OAUTH_*` variable exists in the compose file or in `judge.env.example`, so no Gmail/Microsoft sign-in is offered. `UNIFOLD_AI_CATALOG_URL=off` stops the daily catalog download.
- **Only the HTTP port is published**, on `${JUDGE_BIND}` (default `127.0.0.1`). Put a reverse proxy or a tunnel on the host in front of it.
- **Secrets stay out of git.** `judge.env`, the master key and the generated token file live on the host, outside the checkout. The scripts never print passwords or tokens.
- **Fixtures are checked.** `seed.py --check-fixtures` rejects any address outside the three example domains.

### Firewall (do this on the host)

Docker cannot publish a port from an internal-only network, so the `unifold` container sits on a normal bridge (`judge-edge`, `172.31.77.0/24` by default). Block everything that starts inside that subnet:

```bash
sudo iptables  -I DOCKER-USER -s 172.31.77.0/24 -m conntrack --ctstate NEW -j DROP
# add the same for IPv6 if the Docker daemon uses it: ip6tables -I DOCKER-USER -s <ipv6-subnet> ... -j DROP
```

Replies to requests that come in through the published port are `ESTABLISHED` and still pass. Persist the rule with your distribution's mechanism (`iptables-persistent`, `nftables`, and so on). Change the subnet with `JUDGE_EDGE_SUBNET` and keep the rule in sync.

## Deploy

1. Create the settings file and fill in every `CHANGE_ME`:

   ```bash
   cp scripts/demo-seed/judge.env.example scripts/demo-seed/judge.env
   $EDITOR scripts/demo-seed/judge.env
   ```

   | Variable | Required | Meaning |
   | :--- | :--- | :--- |
   | `UNIFOLD_ADMIN_PASSWORD` | yes | Password of the `judge` user (12+ characters). |
   | `GREENMAIL_PASSWORD` | yes | Password of the fake mailboxes. Letters and digits only. |
   | `DEMO_AGENT_TOKEN` | recommended | `gy_pat_` + 32 letters or digits; the stable judge token. |
   | `JUDGE_DATA_DIR`, `JUDGE_SECRETS_DIR` | yes | Absolute host paths. The secrets directory must not be inside the data directory. |
   | `JUDGE_BIND`, `JUDGE_PORT` | no | Defaults `127.0.0.1` and `8091`. |
   | `JUDGE_EDGE_SUBNET`, `UNIFOLD_TRUSTED_PROXIES` | no | Defaults `172.31.77.0/24` and `172.31.77.1/32` (the bridge gateway, which is the source address of a proxy or tunnel on the host). |
   | `UNIFOLD_PUBLIC_URL`, `UNIFOLD_COOKIE_SECURE`, `UNIFOLD_ADMIN_USERNAME`, `TZ` | no | Defaults `https://kiroween.sueexin.dev`, `always`, `judge` and `UTC`. |

2. First start. `--init` creates the directories, the `.unifold-judge` marker in the data directory and a master key in the secrets directory, then runs a full reset. The seeder acknowledges the key backup, which clears the "back up your key" banner:

   ```bash
   bash scripts/demo-seed/reset.sh --init --build
   ```

   Or step by step with the Makefile: `make demo-up` (initialise, build, start), then `make demo-seed`.

3. Point your reverse proxy or tunnel at `http://127.0.0.1:8091` and apply the firewall rule above.

4. Daily reset, for example from cron at a quiet hour:

   ```cron
   17 4 * * *  cd /srv/unifold && bash scripts/demo-seed/reset.sh >> /var/log/unifold-judge-reset.log 2>&1
   ```

## Reset

`bash scripts/demo-seed/reset.sh` (or `make demo-reset`; add `--build` to rebuild the image) does the following:

1. Refuses to run unless `JUDGE_DATA_DIR` contains the `.unifold-judge` marker, and unless the master key exists.
2. Stops the stack and deletes everything in the data directory except the marker (database, WAL files, body and attachment caches, the generated token file). The master key in the secrets directory is never touched.
3. Recreates `unifold` and `greenmail`. The empty database makes Unifold create the `judge` user from the environment, and the new GreenMail container starts without mail.
4. Runs the seeder. `--no-seed` skips this step.

A reset signs every browser out, because sessions live in the database. The agent token and the login password stay the same.

## The stable judge token

Unifold stores only the first 12 characters and the SHA-256 of an agent token, and the API hands out a random plaintext once. The token given to judges has to survive the daily reset, so with `DEMO_AGENT_TOKEN` set the seeder creates the token through the API (name "Kiroween judge (read + send, approval required)", `send` level, all five mailboxes, approval required) and then rewrites that one row's `token_prefix` and `token_hash` in the SQLite file so that exactly `DEMO_AGENT_TOKEN` is valid. The trade-offs are written up in [`design.md`](../../.kiro/specs/judge-demo/design.md#stable-judge-token-trade-off).

Without `DEMO_AGENT_TOKEN`, the seeder keeps the random token and writes it to `$JUDGE_DATA_DIR/.judge-agent-token` (mode `0600`). It is not printed. Because a reset wipes that file, set `DEMO_AGENT_TOKEN` for anything that outlives one day.

## Rotate credentials

- **Judge password:** change `UNIFOLD_ADMIN_PASSWORD` in `judge.env`, then reset. The user is recreated from the environment on the empty database.
- **Judge agent token:** put a new `gy_pat_` value in `DEMO_AGENT_TOKEN` and reset. The old value stops working because the database is rebuilt. Revoke it in the web console first if you cannot reset right away.
- **Mailbox password:** change `GREENMAIL_PASSWORD` and reset (GreenMail and the stored mailbox credential are both recreated).

## Check without Docker

```bash
python3 scripts/demo-seed/seed.py --check-fixtures
```

prints the fixture summary and exits `0`, or lists the broken rules and exits `2`.

## Troubleshooting

- `seed: FAILED: ... RATE_LIMITED`: Unifold throttles repeated logins from one address. Wait a few minutes or restart `unifold`.
- `... is partly filled`: GreenMail holds some but not all fixtures. Run `reset.sh`; seeding assumes an empty GreenMail.
- Empty message bodies and snippets: the GreenMail image must be 2.1.16 or newer. Version 2.1.15 (used by `make itest`) answers partial `FETCH` requests in a form Unifold's IMAP client cannot parse.
- Wrong client IP or cookie problems behind a proxy: check `UNIFOLD_TRUSTED_PROXIES` against the source address the container sees, and keep `UNIFOLD_COOKIE_SECURE=always` only when users reach it over HTTPS.
