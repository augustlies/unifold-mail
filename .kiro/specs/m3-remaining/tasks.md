> 本文件由 docs/milestones 镜像生成，施工以 docs/milestones 为唯一依据，两者冲突时以 docs/milestones 为准。

# m3-remaining —— 任务清单

来源：`docs/milestones/M3.md`。一张卡一条，按卡号顺序执行；每张卡开工前确认「前置」已推送到 `main`。

- [ ] **M3-T08b** 实现回复/转发初始态格式化与「默认发信身份选择」纯函数（`web/src/lib/composeInit.ts`）。
  - [ ] `pnpm --filter @unifold/web typecheck && pnpm --filter @unifold/web test`
  - [ ] 标准：类型检查零错误，单元测试 100% 通过，所有 `.ts` / `.tsx` 文件均不超过 350 行。

- [ ] **M3-T08c** 实现 ComposeModal 弹窗骨架与发件人身份下拉（receive_only 过滤与回退提示）。
  - [ ] `pnpm --filter @unifold/web typecheck && pnpm --filter @unifold/web test`
  - [ ] 标准：类型检查零错误，单元测试 100% 通过，所有 `.ts` / `.tsx` 文件均不超过 350 行。

- [ ] **M3-T08d** 接入草稿 2 秒防抖自动保存、发送请求与 InboxPage 写信/回复/转发入口。
  - [ ] `pnpm --filter @unifold/web typecheck && pnpm --filter @unifold/web test && pnpm --filter @unifold/web build`
  - [ ] 标准：前端类型检查、单元测试与构建 100% 通过，所有 `.ts` / `.tsx` 文件均不超过 350 行。

- [ ] **M3-T09b1** 账号文件夹弹窗——列表渲染、Gmail 默认禁用原因标签与「立即同步」。
  - [ ] `pnpm --filter @unifold/web typecheck && pnpm --filter @unifold/web test`
  - [ ] 标准：类型检查零错误，单元测试 100% 通过，所有 `.tsx` 文件均不超过 350 行。

- [ ] **M3-T09b2** 文件夹角色/同步开关实时保存（PATCH）与 AccountsPage「文件夹设置」入口。
  - [ ] `pnpm --filter @unifold/web typecheck && pnpm --filter @unifold/web test`
  - [ ] 标准：类型检查零错误，单元测试 100% 通过，所有 `.tsx` 文件均不超过 350 行。

- [x] **M3-T10a** M3 端到端测试夹具（多账号 fakemail 实例 + SSE 事件流读取 + 远端命令计数）。
  - [ ] `cd backend && go vet ./... && go test -race ./internal/api/... ./pkg/fakemail/...`
  - [ ] 标准：既有全部后端测试保持 100% 通过，go vet 零告警，新增/修改的每个 `*.go` 文件（含 fakemail）均 ≤ 350 行。

- [x] **M3-T10b** M3 端到端——SSE 实时事件与「不支持 MOVE」时的 `COPY + \Deleted + EXPUNGE` 回落。
  - [ ] `cd backend && go test -v -race -run TestMilestone3EndToEnd ./internal/api/...`
  - [ ] 标准：SSE 实时事件与 MOVE 回落测试 100% 通过，所有代码与测试文件均不超过 350 行。

- [ ] **M3-T10c** M3 端到端——草稿发信联动与 qq.com / 163.com「已发送」去重（APPEND 差异）。
  - [ ] `make test && make lint`
  - [ ] 标准：全仓前后端测试与静态检查 100% 通过，所有代码与测试文件均不超过 350 行。

## 备注

- M3-T08b / T08c / T08d / T09b1 / T09b2 在 M3.md 中标注「暂缓（2026-11-10 主人定：前端先做最简控制台，写信弹窗与文件夹设置弹窗以后再做；不在施工队列）」，恢复施工前需主人确认。
- 每张卡完成后按 `AGENTS.md` 格式提交（`git commit -s`），不提交 `packages/shared/src/types/`。
