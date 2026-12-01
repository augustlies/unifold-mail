> This file is a mirror generated from docs/milestones. Implementation follows docs/milestones as the single source of truth; if the two conflict, docs/milestones wins.

# m3-remaining — Task List

Source: `docs/milestones/M3.md`. One entry per card, worked in card-number order; before starting each card, confirm its "Prerequisites" have been pushed to `main`.

- [ ] **M3-T08b** Implement pure functions for reply/forward initial-state formatting and "default sending identity selection" (`web/src/lib/composeInit.ts`).
  - [ ] `pnpm --filter @unifold/web typecheck && pnpm --filter @unifold/web test`
  - [ ] Criteria: zero type-check errors, 100% of unit tests pass, and no `.ts` / `.tsx` file exceeds 350 lines.

- [ ] **M3-T08c** Implement the ComposeModal skeleton and sender identity dropdown (receive_only filtering and fallback notice).
  - [ ] `pnpm --filter @unifold/web typecheck && pnpm --filter @unifold/web test`
  - [ ] Criteria: zero type-check errors, 100% of unit tests pass, and no `.ts` / `.tsx` file exceeds 350 lines.

- [ ] **M3-T08d** Wire up 2-second debounced draft autosave, the send request, and the InboxPage compose/reply/forward entry points.
  - [ ] `pnpm --filter @unifold/web typecheck && pnpm --filter @unifold/web test && pnpm --filter @unifold/web build`
  - [ ] Criteria: frontend type check, unit tests, and build pass 100%, and no `.ts` / `.tsx` file exceeds 350 lines.

- [ ] **M3-T09b1** Account folders modal: list rendering, Gmail default-disabled reason label, and "Sync now".
  - [ ] `pnpm --filter @unifold/web typecheck && pnpm --filter @unifold/web test`
  - [ ] Criteria: zero type-check errors, 100% of unit tests pass, and no `.tsx` file exceeds 350 lines.

- [ ] **M3-T09b2** Live saving (PATCH) of folder role/sync toggle and the AccountsPage "Folder settings" entry point.
  - [ ] `pnpm --filter @unifold/web typecheck && pnpm --filter @unifold/web test`
  - [ ] Criteria: zero type-check errors, 100% of unit tests pass, and no `.tsx` file exceeds 350 lines.

- [x] **M3-T10a** M3 end-to-end test fixtures (multi-account fakemail instances + SSE event stream reading + remote command counting).
  - [ ] `cd backend && go vet ./... && go test -race ./internal/api/... ./pkg/fakemail/...`
  - [ ] Criteria: all existing backend tests still pass 100%, go vet reports zero warnings, and every new/modified `*.go` file (including fakemail) is ≤ 350 lines.

- [x] **M3-T10b** M3 end-to-end: SSE real-time events and the `COPY + \Deleted + EXPUNGE` fallback when MOVE is unsupported.
  - [ ] `cd backend && go test -v -race -run TestMilestone3EndToEnd ./internal/api/...`
  - [ ] Criteria: SSE real-time event and MOVE fallback tests pass 100%, and no code or test file exceeds 350 lines.

- [ ] **M3-T10c** M3 end-to-end: draft-to-send flow and qq.com / NetEase 163 "Sent" deduplication (APPEND difference).
  - [ ] `make test && make lint`
  - [ ] Criteria: all frontend and backend tests and static checks across the repo pass 100%, and no code or test file exceeds 350 lines.

## Notes

- M3-T08b / T08c / T08d / T09b1 / T09b2 are marked in M3.md as "On hold (decided by the owner on 2026-11-10: build the simplest frontend console first; the compose modal and folder settings modal come later; not in the work queue)". Resuming work on them requires the owner's confirmation.
- After each card is finished, commit in the `AGENTS.md` format (`git commit -s`), and do not commit `packages/shared/src/types/`.
