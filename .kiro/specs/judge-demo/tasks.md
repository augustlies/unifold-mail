# Tasks: Judge demo instance

- [x] JD-T1 Spec: requirements, design, tasks (`.kiro/specs/judge-demo/`)
- [x] JD-T2 Read the real API: login (Bearer via `client:"mobile"`), accounts (`none` security accepted), agent tokens, send, approvals, preferences
- [x] JD-T3 Fixtures: 5 mailboxes, ~50 messages, 9 threads, attachments, 2 HTML newsletters, 3 verification codes (JD-R3, JD-R4)
- [x] JD-T4 `demo_fixtures.py`, `demo_attachments.py`, `--check-fixtures` (JD-R10)
- [x] JD-T5 `demo_greenmail.py`, `demo_unifold_api.py`, `demo_token_pin.py`, `seed.py` (JD-R5, JD-R6, JD-R7)
- [x] JD-T6 `compose.judge.yml`, `judge.env.example` (JD-R1, JD-R2, JD-R9)
- [x] JD-T7 `reset.sh` with marker guard (JD-R8)
- [x] JD-T8 `README.md`, Makefile targets `demo-up` / `demo-seed` / `demo-reset`, `.gitignore`
- [x] JD-T9 Judge URL: README, `.kiro/settings/mcp.json`, `check-personal-info.sh`, `.kiro/README.md` row (JD-R11)
- [x] JD-T10 Verify: `py_compile`, `bash -n`, `compose config`, fixtures check, dry run if possible, `go vet`, license check
