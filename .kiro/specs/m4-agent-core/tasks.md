> 本文件由 docs/milestones 镜像生成，施工以 docs/milestones 为唯一依据，两者冲突时以 docs/milestones 为准。

# m4-agent-core —— 任务清单

来源：`docs/milestones/M4.md`。一张卡一条，按卡号顺序执行；每张卡开工前确认「前置」已推送到 `main`。

- [x] **M4-T01d** outbound_approvals Repository——状态流转 `UpdateApprovalStatus`（防重复发信）。
  - [ ] `cd backend && go test -v -race ./internal/db/repository/...`
  - [ ] 标准：状态流转与并发防重单测 100% 通过，所有 `.go` 文件均 ≤ 350 行。

- [x] **M4-T01e** Agent Token 鉴权中间件 `agent_auth.go`（Bearer 校验、过期/吊销、身份注入）。
  - [ ] `cd backend && go test -v -race ./internal/api/middleware/...`
  - [ ] 标准：鉴权与身份注入单测 100% 通过，`agent_auth.go` ≤ 350 行。

- [x] **M4-T01f** 组合中间件 `AuthenticateUserOrAgent`（人类会话与 Agent Token 双兼容）。
  - [ ] `cd backend && go test -v -race ./internal/api/middleware/...`
  - [ ] 标准：组合鉴权单测 100% 通过，所有 `.go` 文件均 ≤ 350 行。

- [x] **M4-T01g** `agent_scope.go`——三档权限层级校验与允许邮箱白名单校验。
  - [ ] `cd backend && go test -v -race ./internal/api/middleware/...`
  - [ ] 标准：三档权限边界与邮箱范围隔离单测 100% 通过，`agent_scope.go` ≤ 350 行。

- [x] **M4-T01h** `agent_scope.go`——硬性安全限制（禁永久删除、垃圾箱/废纸篓屏蔽、自动审计）。
  - [ ] `cd backend && go test -v -race ./internal/api/middleware/... ./internal/db/repository/...`
  - [ ] 标准：三档权限边界、邮箱范围隔离与 Repository 单测 100% 通过，所有新建/修改 `.go` 文件均不超过 350 行。

- [ ] **M4-T03d** `approval_handler.go`——人类一键「批准」并真正发信（复用 M4-T03b 发信核心）。
  - [ ] `cd backend && go test -v -race -run TestApproval ./internal/api/...`
  - [ ] 标准：人工确认队列与防 Agent 自批测试全部通过；免确认每日限额部分由 M4-T03b 覆盖，两条命令均需绿；所有文件均 ≤ 350 行。

- [ ] **M4-T03e** 路由装配——挂载审批接口并把发信接口中间件改为「人类会话 + send 档位 Agent」。
  - [ ] `cd backend && go build ./... && go test -v -race -run 'TestApproval|TestAgentSend' ./internal/api/... && go test -race ./...`
  - [ ] 标准：人工确认队列、防 Agent 自批、免确认每日限额测试全部通过，所有文件均 ≤ 350 行；既有全部后端测试保持绿；`router.go` / `routes_app.go` / `routes_agent.go` 均 ≤ 350 行；发信接口对人类会话行为零变化。

- [ ] **M4-T04a** `agent_token_handler.go`——令牌列表与创建接口（明文仅返回一次）。
  - [ ] `cd backend && go test -v -race -run TestAgent ./internal/api/...`
  - [ ] 标准：令牌创建/列表与「明文只返回一次」安全要求单测 100% 通过，所有 `.go` 文件均 ≤ 350 行。

- [ ] **M4-T04b** `agent_token_handler.go`——令牌更新（档位/邮箱范围/免确认/日限额）与吊销。
  - [ ] `cd backend && go test -v -race -run TestAgent ./internal/api/...`
  - [ ] 标准：令牌生命周期（创建/更新/吊销）与审计单测 100% 通过，所有 `.go` 文件均 ≤ 350 行。

- [ ] **M4-T04c** `audit_handler.go`——审计日志分页查询接口与 Agent 返回正文清洗包裹辅助函数。
  - [ ] `cd backend && go test -v -race -run 'TestAudit|TestAgent' ./internal/api/...`
  - [ ] 标准：审计分页与正文包裹辅助函数单测 100% 通过，所有 `.go` 文件均 ≤ 350 行。

- [ ] **M4-T04d** `message_handler.go`——接入 Agent 鉴权、邮箱范围/垃圾箱过滤与正文防注入包裹。
  - [ ] `cd backend && go test -v -race -run 'TestAgent|TestAudit' ./internal/api/...`
  - [ ] 标准：令牌生命周期、Agent 读信自动防注入包裹及审计日志测试通过，所有文件均 ≤ 350 行。

- [ ] **M4-T05a1** 原生 MCP Server 骨架（`/mcp` Streamable HTTP 与 `/mcp/sse`）+ Agent 鉴权与审计钩子。
  - [ ] `cd backend && go test -v -race -run TestMCPServer ./internal/mcpserver/... && go build ./...`
  - [ ] 标准：MCP 双端点鉴权与审计钩子单测 100% 通过，所有 `.go` 文件均 ≤ 350 行。

- [ ] **M4-T05a2** MCP 只读工具 `list_accounts`（授权邮箱列表，严禁凭据字段）。
  - [ ] `cd backend && go test -v -race -run TestMCPRead ./internal/mcpserver/...`
  - [ ] 标准：`list_accounts` 工具与鉴权/脱敏单测 100% 通过，所有 `.go` 文件均 ≤ 350 行。

- [ ] **M4-T05a3** MCP 只读工具 `search_emails`（双引擎搜索、白名单与 trash/junk 屏蔽）。
  - [ ] `cd backend && go test -v -race -run TestMCPRead ./internal/mcpserver/...`
  - [ ] 标准：搜索工具与白名单/垃圾箱隔离单测 100% 通过，所有 `.go` 文件均 ≤ 350 行。

- [ ] **M4-T05a4** MCP 只读工具 `read_email_thread` 与 `list_pending_approvals`（防注入包裹）。
  - [ ] `cd backend && go test -v -race -run TestMCPRead ./internal/mcpserver/...`
  - [ ] 标准：4 个只读 MCP 工具与鉴权隔离单测 100% 通过，所有文件均 ≤ 350 行。

- [ ] **M4-T05b1** MCP 整理工具 `organize_emails`（含「禁止永久删除」硬性限制）。
  - [ ] `cd backend && go test -v -race -run TestMCPWrite ./internal/mcpserver/...`
  - [ ] 标准：整理工具权限档位、禁止永久删除与白名单校验单测 100% 通过，所有 `.go` 文件均 ≤ 350 行。

- [ ] **M4-T05b2** MCP 草稿与发信工具 `create_draft` / `send_email`（复用审批与每日限额逻辑）。
  - [ ] `cd backend && go test -v -race ./internal/mcpserver/...`
  - [ ] 标准：全部 7 个 MCP 工具单测 100% 通过，所有文件均 ≤ 350 行。

- [ ] **M4-T06b** `docs/openapi.yaml` 新增 Agent 令牌接口规格（4 个方法 + schemas）。
  - [ ] `make gen-api && pnpm --filter @unifold/shared typecheck`
  - [ ] 标准：规格与实现一致、类型生成零错误、`git status` 确认未暂存 `packages/shared/src/types/`；`docs/openapi.yaml` 净增 ≤ 约 130 行。

- [ ] **M4-T06c** `docs/openapi.yaml` 新增审批与审计日志接口规格（4 个路径 + schemas）。
  - [ ] `make gen-api && pnpm --filter @unifold/shared typecheck`
  - [ ] 标准：规格与实现一致、类型生成零错误、`git status` 确认未暂存 `packages/shared/src/types/`；净增 ≤ 约 130 行。

- [ ] **M4-T06d** `packages/shared/src/api-client/agent.ts`——Agent 令牌管理客户端方法与类型别名。
  - [ ] `pnpm --filter @unifold/shared typecheck && pnpm --filter @unifold/shared test`
  - [ ] 标准：类型检查与单元测试 100% 通过，且 `git status` 确认未暂存 `packages/shared/src/types/`；`agent.ts` ≤ 350 行、`index.ts` ≤ 210 行。

- [ ] **M4-T06e** `packages/shared/src/api-client/agent.ts`——审批队列与审计日志客户端方法。
  - [ ] `make gen-api && pnpm --filter @unifold/shared typecheck && pnpm --filter @unifold/shared test`
  - [ ] 标准：类型生成、类型检查与单元测试 100% 通过，且 `git status` 确认未暂存 `packages/shared/src/types/`。

- [ ] **M4-T10a** M4 端到端测试夹具（MCP JSON-RPC 调用、令牌签发、恶意邮件构造、审批事件等待）。
  - [ ] `cd backend && go vet ./... && go test -race ./internal/api/...`
  - [ ] 标准：既有全部测试保持 100% 通过（本卡不得引入失败），`go vet` 零告警，新增/修改的每个 `*.go` 文件（含 fakemail）均 ≤ 350 行。

- [ ] **M4-T10b** M4 端到端——AI Agent 接入与防提示词注入（MCP 与 HTTP 双通道读信）。
  - [ ] `cd backend && go test -v -race -run TestMilestone4EndToEnd ./internal/api/...`
  - [ ] 标准：Agent 令牌签发与防提示词注入端到端测试 100% 通过，所有测试文件均 ≤ 350 行。

- [ ] **M4-T10c** M4 端到端——AI 发信人工审批全链路（防自批、批准后真实发出、审计闭环）。
  - [ ] `make test && make lint`
  - [ ] 标准：全仓测试与静态检查 100% 通过，且无任何 `.go`/`.ts`/`.tsx` 源码或测试文件超过 350 行；`git status` 确认未提交 `packages/shared/src/types/`。

## 备注

- 每张卡完成后按 `AGENTS.md` 格式提交（`git commit -s`），提交信息带 `[M4-Txx]` 卡号。
- 前端页面相关卡（M4-T07a ~ T09b）见 `m4-web-console`。
