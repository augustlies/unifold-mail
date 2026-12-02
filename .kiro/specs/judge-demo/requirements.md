# Requirements: Judge demo instance (JD)

> Kiroween 2026 hackathon. Tooling only: a fake-mail seed and a daily reset for a separate public
> instance (`https://kiroween.sueexin.dev`) that judges can try. No production backend or web
> behaviour changes, no new Go or npm dependency (`AGENTS.md` iron rule 1). Code lives in
> `scripts/demo-seed/`.

## Glossary

- **Judge instance**: a second Unifold deployment (compose project `unifold-judge`) that contains only fake mail.
- **Seeder**: `scripts/demo-seed/seed.py`, a Python standard-library program.
- **Judge token**: the one `gy_pat_` agent token given to judges in the Devpost submission.

## Requirements (EARS)

- **JD-R1 Isolation.** The judge instance SHALL run only against a GreenMail container, SHALL NOT define any OAuth
  variable, and SHALL NOT publish any GreenMail port.
- **JD-R2 No real delivery.** WHEN an approved or directly sent message leaves Unifold, THEN its SMTP connection SHALL
  terminate at GreenMail, which stores mail in memory and never relays.
- **JD-R3 Fake content only.** The fixtures SHALL contain English text and addresses on `example.com`, `example.org`
  and `example.net` (including subdomains) only, with 40–60 messages in 4–5 mailboxes and 8–10 multi-message threads.
- **JD-R4 Realistic mail.** The fixtures SHALL include correct `Message-ID` / `In-Reply-To` / `References` chains, dates
  spread over the last three weeks relative to seed time, unread and flagged messages, 2–3 small attachments (PDF, CSV,
  PNG), at least two HTML newsletters and 2–3 verification-code messages dated minutes before seeding.
- **JD-R5 Seeding.** WHEN the seeder runs, THEN it SHALL wait for GreenMail and Unifold, append the fixtures with their
  dates and flags, log in as the judge user, set the language to `en-US`, add each mailbox, sync it and verify the
  message count.
- **JD-R6 Stable token.** WHERE `DEMO_AGENT_TOKEN` is set, the seeder SHALL make exactly that plaintext valid for the
  judge token after every reset. WHERE it is unset, the seeder SHALL write the new token to a `0600` file and SHALL NOT
  print it.
- **JD-R7 Approval queue.** WHEN seeding finishes, THEN one or two agent-authored replies SHALL wait in the approval
  queue as `pending`, created through the normal agent send endpoint (`AGENTS.md` iron rule 9).
- **JD-R8 Reset.** WHEN `reset.sh` runs, THEN it SHALL wipe the judge database and cache but not the master key, restart
  GreenMail, recreate the judge user from the environment and reseed. IF the data directory has no `.unifold-judge`
  marker, THEN it SHALL refuse to run.
- **JD-R9 No secrets in git.** The repository SHALL ship only placeholders (`judge.env.example`); `judge.env` and
  generated token files SHALL be git-ignored.
- **JD-R10 Verifiable.** The seeder SHALL offer `--check-fixtures`, which fails when fixtures break JD-R3 or JD-R4.
- **JD-R11 Public URL.** The repository SHALL point judges and `.kiro/settings/mcp.json` at
  `https://kiroween.sueexin.dev`, SHALL contain no other private host name, and `scripts/check-personal-info.sh` SHALL
  allow exactly that host.
