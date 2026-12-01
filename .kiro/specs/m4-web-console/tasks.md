> This file is a generated mirror of docs/milestones. Implementation follows docs/milestones as the single source of truth; if the two conflict, docs/milestones wins.

# m4-web-console — Task list

Source: `docs/milestones/M4.md`. One entry per card, worked in card-number order; before starting each card, confirm its "Prerequisites" have been pushed to `main`.

- [ ] **M4-T07a** Full typecheck coverage in `web/package.json` + "AI 令牌管理页" (AI token management page) list and one-click revoke.
  - [ ] `pnpm --filter @unifold/web typecheck && pnpm --filter @unifold/web test`
  - [ ] Criteria: zero type-check errors (now covering all of `src`), 100% of component unit tests pass, every `.ts`/`.tsx` file ≤ 350 lines.

- [ ] **M4-T07b** `CreateTokenModal.tsx` — form for creating an AI key (three permission levels, mailbox scope, expiry).
  - [ ] `pnpm --filter @unifold/web typecheck && pnpm --filter @unifold/web test`
  - [ ] Criteria: zero type-check errors, 100% of form component unit tests pass, every `.tsx` file ≤ 350 lines.

- [ ] **M4-T07c** `CreateTokenModal.tsx` submit logic (auto-approve + daily limit) and the AgentTokensPage create entry point.
  - [ ] `pnpm --filter @unifold/web typecheck && pnpm --filter @unifold/web test`
  - [ ] Criteria: zero type-check errors, 100% of component unit tests pass, every `.tsx` file ≤ 350 lines.

- [ ] **M4-T07d** `McpConfigSnippetModal.tsx` — one-time plaintext key display and Claude Desktop / Cursor / Hark connection snippets.
  - [ ] `pnpm --filter @unifold/web typecheck && pnpm --filter @unifold/web test`
  - [ ] Criteria: zero type-check errors, component unit tests pass (including JSON validity of the config snippets for all three clients), every `.ts`/`.tsx` file ≤ 350 lines.

- [ ] **M4-T08a** `ApprovalsPage.tsx` — pending queue and one-click approve/reject actions.
  - [ ] `pnpm --filter @unifold/web typecheck && pnpm --filter @unifold/web test`
  - [ ] Criteria: type checks and component tests all pass, every file ≤ 350 lines.

- [ ] **M4-T08b** `ApprovalsPage.tsx` — sent-mail history filtering and paginated loading.
  - [ ] `pnpm --filter @unifold/web typecheck && pnpm --filter @unifold/web test`
  - [ ] Criteria: type checks and component tests all pass, every file ≤ 350 lines.

- [ ] **M4-T08c** `ApprovalToastBanner.tsx` — SSE real-time "一键批准/驳回" (one-click approve/reject) notification banner.
  - [ ] `pnpm --filter @unifold/web typecheck && pnpm --filter @unifold/web test`
  - [ ] Criteria: type checks and component tests all pass, every file ≤ 350 lines.

- [ ] **M4-T09a** `AuditLogsPage.tsx` — paginated list of security and Agent-call audit logs.
  - [ ] `pnpm --filter @unifold/web typecheck && pnpm --filter @unifold/web test`
  - [ ] Criteria: type checks and component tests all pass, every file ≤ 350 lines.

- [ ] **M4-T09b** Security center sub-navigation container (TOTP / AI tokens / approvals / audit) + global approval banner mount.
  - [ ] `pnpm --filter @unifold/web typecheck && pnpm --filter @unifold/web test && pnpm --filter @unifold/web build`
  - [ ] Criteria: frontend type checks, unit tests and build 100% pass, every file ≤ 350 lines.

## Notes

- After each card is complete, commit in the `AGENTS.md` format (`git commit -s`), with the `[M4-Txx]` card number in the commit message.
- The backend token, approval, audit and MCP implementation is in `m4-agent-core`; the cards in this spec depend on its M4-T06d / T06e client methods.
