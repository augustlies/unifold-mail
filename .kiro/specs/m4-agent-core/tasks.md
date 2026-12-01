> This file is a mirror generated from docs/milestones. Implementation follows docs/milestones as the single source of truth; if the two conflict, docs/milestones wins.

# m4-agent-core: Task list

Source: `docs/milestones/M4.md`. One entry per card, worked in card-number order; before starting each card, confirm its "prerequisites" have been pushed to `main`.

- [x] **M4-T01d** outbound_approvals Repository: status transition `UpdateApprovalStatus` (prevents duplicate sends).
  - [ ] `cd backend && go test -v -race ./internal/db/repository/...`
  - [ ] Criteria: status transition and concurrent duplicate-prevention unit tests pass 100%, and all `.go` files are ≤ 350 lines.

- [x] **M4-T01e** Agent Token authentication middleware `agent_auth.go` (Bearer validation, expiry/revocation, identity injection).
  - [ ] `cd backend && go test -v -race ./internal/api/middleware/...`
  - [ ] Criteria: authentication and identity injection unit tests pass 100%, `agent_auth.go` ≤ 350 lines.

- [x] **M4-T01f** Combined middleware `AuthenticateUserOrAgent` (compatible with both human sessions and Agent Tokens).
  - [ ] `cd backend && go test -v -race ./internal/api/middleware/...`
  - [ ] Criteria: combined authentication unit tests pass 100%, all `.go` files are ≤ 350 lines.

- [x] **M4-T01g** `agent_scope.go`: three-level permission hierarchy checks and allowed-mailbox allowlist checks.
  - [ ] `cd backend && go test -v -race ./internal/api/middleware/...`
  - [ ] Criteria: three-level permission boundary and mailbox scope isolation unit tests pass 100%, `agent_scope.go` ≤ 350 lines.

- [x] **M4-T01h** `agent_scope.go`: hard security limits (no permanent delete, Junk/Trash blocked, automatic auditing).
  - [ ] `cd backend && go test -v -race ./internal/api/middleware/... ./internal/db/repository/...`
  - [ ] Criteria: three-level permission boundary, mailbox scope isolation, and Repository unit tests pass 100%; all new/modified `.go` files are no more than 350 lines.

- [ ] **M4-T03d** `approval_handler.go`: human one-click "Approve" that actually sends (reusing the M4-T03b send core).
  - [ ] `cd backend && go test -v -race -run TestApproval ./internal/api/...`
  - [ ] Criteria: human confirmation queue and Agent self-approval prevention tests all pass; the no-confirmation daily limit part is covered by M4-T03b, and both commands must be green; all files are ≤ 350 lines.

- [ ] **M4-T03e** Route wiring: mount the approval endpoints and change the send endpoint middleware to "human session + send-level Agent".
  - [ ] `cd backend && go build ./... && go test -v -race -run 'TestApproval|TestAgentSend' ./internal/api/... && go test -race ./...`
  - [ ] Criteria: human confirmation queue, Agent self-approval prevention, and no-confirmation daily limit tests all pass, all files are ≤ 350 lines; all existing backend tests stay green; `router.go` / `routes_app.go` / `routes_agent.go` are all ≤ 350 lines; the send endpoint's behavior for human sessions is unchanged.

- [ ] **M4-T04a** `agent_token_handler.go`: token list and create endpoints (plaintext returned only once).
  - [ ] `cd backend && go test -v -race -run TestAgent ./internal/api/...`
  - [ ] Criteria: token create/list and "plaintext returned only once" security unit tests pass 100%, all `.go` files are ≤ 350 lines.

- [ ] **M4-T04b** `agent_token_handler.go`: token update (level/mailbox scope/no confirmation/daily limit) and revocation.
  - [ ] `cd backend && go test -v -race -run TestAgent ./internal/api/...`
  - [ ] Criteria: token lifecycle (create/update/revoke) and audit unit tests pass 100%, all `.go` files are ≤ 350 lines.

- [ ] **M4-T04c** `audit_handler.go`: paginated audit log query endpoint and helpers for sanitizing and wrapping bodies returned to Agents.
  - [ ] `cd backend && go test -v -race -run 'TestAudit|TestAgent' ./internal/api/...`
  - [ ] Criteria: audit pagination and body-wrapping helper unit tests pass 100%, all `.go` files are ≤ 350 lines.

- [ ] **M4-T04d** `message_handler.go`: adopt Agent authentication, mailbox scope/Junk filtering, and anti-injection body wrapping.
  - [ ] `cd backend && go test -v -race -run 'TestAgent|TestAudit' ./internal/api/...`
  - [ ] Criteria: token lifecycle, automatic anti-injection wrapping for Agent mail reads, and audit log tests pass, all files are ≤ 350 lines.

- [ ] **M4-T05a1** Native MCP Server skeleton (`/mcp` Streamable HTTP and `/mcp/sse`) + Agent authentication and audit hooks.
  - [ ] `cd backend && go test -v -race -run TestMCPServer ./internal/mcpserver/... && go build ./...`
  - [ ] Criteria: MCP dual-endpoint authentication and audit hook unit tests pass 100%, all `.go` files are ≤ 350 lines.

- [ ] **M4-T05a2** MCP read-only tool `list_accounts` (authorized mailbox list, no credential fields).
  - [ ] `cd backend && go test -v -race -run TestMCPRead ./internal/mcpserver/...`
  - [ ] Criteria: `list_accounts` tool and authentication/redaction unit tests pass 100%, all `.go` files are ≤ 350 lines.

- [ ] **M4-T05a3** MCP read-only tool `search_emails` (dual-engine search, allowlist and trash/junk blocking).
  - [ ] `cd backend && go test -v -race -run TestMCPRead ./internal/mcpserver/...`
  - [ ] Criteria: search tool and allowlist/Junk isolation unit tests pass 100%, all `.go` files are ≤ 350 lines.

- [ ] **M4-T05a4** MCP read-only tools `read_email_thread` and `list_pending_approvals` (anti-injection wrapping).
  - [ ] `cd backend && go test -v -race -run TestMCPRead ./internal/mcpserver/...`
  - [ ] Criteria: unit tests for the 4 read-only MCP tools and authentication isolation pass 100%, all files are ≤ 350 lines.

- [ ] **M4-T05b1** MCP organize tool `organize_emails` (including the "no permanent delete" hard limit).
  - [ ] `cd backend && go test -v -race -run TestMCPWrite ./internal/mcpserver/...`
  - [ ] Criteria: organize tool permission level, no-permanent-delete, and allowlist check unit tests pass 100%, all `.go` files are ≤ 350 lines.

- [ ] **M4-T05b2** MCP draft and send tools `create_draft` / `send_email` (reusing approval and daily limit logic).
  - [ ] `cd backend && go test -v -race ./internal/mcpserver/...`
  - [ ] Criteria: unit tests for all 7 MCP tools pass 100%, all files are ≤ 350 lines.

- [ ] **M4-T06b** `docs/openapi.yaml`: add the Agent token endpoint spec (4 methods + schemas).
  - [ ] `make gen-api && pnpm --filter @unifold/shared typecheck`
  - [ ] Criteria: spec matches the implementation, type generation has zero errors, `git status` confirms `packages/shared/src/types/` is not staged; `docs/openapi.yaml` net increase ≤ about 130 lines.

- [ ] **M4-T06c** `docs/openapi.yaml`: add the approval and audit log endpoint spec (4 paths + schemas).
  - [ ] `make gen-api && pnpm --filter @unifold/shared typecheck`
  - [ ] Criteria: spec matches the implementation, type generation has zero errors, `git status` confirms `packages/shared/src/types/` is not staged; net increase ≤ about 130 lines.

- [ ] **M4-T06d** `packages/shared/src/api-client/agent.ts`: Agent token management client methods and type aliases.
  - [ ] `pnpm --filter @unifold/shared typecheck && pnpm --filter @unifold/shared test`
  - [ ] Criteria: type checks and unit tests pass 100%, and `git status` confirms `packages/shared/src/types/` is not staged; `agent.ts` ≤ 350 lines, `index.ts` ≤ 210 lines.

- [ ] **M4-T06e** `packages/shared/src/api-client/agent.ts`: approval queue and audit log client methods.
  - [ ] `make gen-api && pnpm --filter @unifold/shared typecheck && pnpm --filter @unifold/shared test`
  - [ ] Criteria: type generation, type checks, and unit tests pass 100%, and `git status` confirms `packages/shared/src/types/` is not staged.

- [ ] **M4-T10a** M4 end-to-end test fixtures (MCP JSON-RPC calls, token issuance, malicious email construction, approval event waiting).
  - [ ] `cd backend && go vet ./... && go test -race ./internal/api/...`
  - [ ] Criteria: all existing tests stay 100% passing (this card must not introduce failures), `go vet` has zero warnings, and every new/modified `*.go` file (including fakemail) is ≤ 350 lines.

- [ ] **M4-T10b** M4 end-to-end: AI Agent access and prompt-injection defense (mail reads over both MCP and HTTP channels).
  - [ ] `cd backend && go test -v -race -run TestMilestone4EndToEnd ./internal/api/...`
  - [ ] Criteria: Agent token issuance and prompt-injection defense end-to-end tests pass 100%, all test files are ≤ 350 lines.

- [ ] **M4-T10c** M4 end-to-end: AI send with full human approval flow (self-approval prevention, real send after approval, closed audit loop).
  - [ ] `make test && make lint`
  - [ ] Criteria: repository-wide tests and static checks pass 100%, and no `.go`/`.ts`/`.tsx` source or test file exceeds 350 lines; `git status` confirms `packages/shared/src/types/` is not committed.

## Notes

- After each card is done, commit in the `AGENTS.md` format (`git commit -s`), with the card number `[M4-Txx]` in the commit message.
- Frontend page cards (M4-T07a ~ T09b) are covered in `m4-web-console`.
