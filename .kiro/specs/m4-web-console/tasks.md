> 本文件由 docs/milestones 镜像生成，施工以 docs/milestones 为唯一依据，两者冲突时以 docs/milestones 为准。

# m4-web-console —— 任务清单

来源：`docs/milestones/M4.md`。一张卡一条，按卡号顺序执行；每张卡开工前确认「前置」已推送到 `main`。

- [ ] **M4-T07a** `web/package.json` typecheck 全量覆盖 + 「AI 令牌管理页」列表与一键吊销。
  - [ ] `pnpm --filter @unifold/web typecheck && pnpm --filter @unifold/web test`
  - [ ] 标准：类型检查零错误（且现已覆盖整个 `src`），组件单测 100% 通过，所有 `.ts`/`.tsx` 文件均 ≤ 350 行。

- [ ] **M4-T07b** `CreateTokenModal.tsx`——创建 AI 钥匙表单（三档权限、邮箱范围、过期时间）。
  - [ ] `pnpm --filter @unifold/web typecheck && pnpm --filter @unifold/web test`
  - [ ] 标准：类型检查零错误，表单组件单测 100% 通过，所有 `.tsx` 文件均 ≤ 350 行。

- [ ] **M4-T07c** `CreateTokenModal.tsx` 提交逻辑（免确认 + 每日上限）与 AgentTokensPage 创建入口。
  - [ ] `pnpm --filter @unifold/web typecheck && pnpm --filter @unifold/web test`
  - [ ] 标准：类型检查零错误，组件单测 100% 通过，所有 `.tsx` 文件均 ≤ 350 行。

- [ ] **M4-T07d** `McpConfigSnippetModal.tsx`——一次性明文钥匙展示与 Claude Desktop / Cursor / Hark 接入片段。
  - [ ] `pnpm --filter @unifold/web typecheck && pnpm --filter @unifold/web test`
  - [ ] 标准：类型检查零错误，组件单测通过（含三种客户端配置片段的 JSON 合法性），所有 `.ts`/`.tsx` 文件均 ≤ 350 行。

- [ ] **M4-T08a** `ApprovalsPage.tsx`——待确认队列与一键批准/驳回操作。
  - [ ] `pnpm --filter @unifold/web typecheck && pnpm --filter @unifold/web test`
  - [ ] 标准：类型检查与组件测试全部通过，所有文件均 ≤ 350 行。

- [ ] **M4-T08b** `ApprovalsPage.tsx`——历史发信记录筛选与分页加载。
  - [ ] `pnpm --filter @unifold/web typecheck && pnpm --filter @unifold/web test`
  - [ ] 标准：类型检查与组件测试全部通过，所有文件均 ≤ 350 行。

- [ ] **M4-T08c** `ApprovalToastBanner.tsx`——SSE 实时「一键批准/驳回」通知横幅。
  - [ ] `pnpm --filter @unifold/web typecheck && pnpm --filter @unifold/web test`
  - [ ] 标准：类型检查与组件测试全部通过，所有文件均 ≤ 350 行。

- [ ] **M4-T09a** `AuditLogsPage.tsx`——安全与 Agent 调用审计日志分页列表。
  - [ ] `pnpm --filter @unifold/web typecheck && pnpm --filter @unifold/web test`
  - [ ] 标准：类型检查与组件测试全部通过，所有文件均 ≤ 350 行。

- [ ] **M4-T09b** 安全中心子导航容器（TOTP / AI 令牌 / 审批 / 审计）+ 全局审批横幅挂载。
  - [ ] `pnpm --filter @unifold/web typecheck && pnpm --filter @unifold/web test && pnpm --filter @unifold/web build`
  - [ ] 标准：前端类型检查、单元测试与构建 100% 通过，所有文件均 ≤ 350 行。

## 备注

- 每张卡完成后按 `AGENTS.md` 格式提交（`git commit -s`），提交信息带 `[M4-Txx]` 卡号。
- 后端令牌、审批、审计与 MCP 实现见 `m4-agent-core`；本 spec 的卡依赖其中的 M4-T06d / T06e 客户端方法。
