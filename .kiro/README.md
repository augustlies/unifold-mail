# .kiro —— Kiro 工作区配置

本目录只放 Kiro 的配置与镜像文档，**不复制**仓库既有规矩的正文。

- `steering/`：常驻上下文。`project-rules.md`、`code-map.md`、`anti-spaghetti.md` 为 `inclusion: always`，用 `#[[file:...]]` 引用 `AGENTS.md` / `CODE_MAP.md`；`web-shared-types.md` 只在编辑 `web/**/*.{ts,tsx}` 时生效，要求 API 类型一律从 `@unifold/shared` 引用；`kiroween-theme.md` 只在编辑样式表与 Kiroween 皮肤相关文件时生效（只覆盖令牌、AA 对比度、字体范围、装饰规矩）。
- `specs/`：把 `docs/milestones` 里尚未完成的任务卡镜像成 Kiro spec（`requirements.md` / `design.md` / `tasks.md`）。当前有 `m3-remaining`、`m4-agent-core`、`m4-web-console` 三个目录；`kiroween-theme` 是 Kiroween 2026 黑客松的皮肤 spec（KW-01，先写 spec 再按 tasks.md 施工，不来自 milestones）。
- `hooks/`：`run-tests-on-save.kiro.hook` 在保存后端 Go 或前端 TS/TSX 文件后，让 agent 对改动所在部分跑相关测试并报告失败用例；`theme-contrast-check.kiro.hook` 在改 `web/src/styles/**/*.css` 或 Kiroween 令牌文件后，让 agent 跑 `kiroweenContrast.test.ts` 等对比度守卫并报告不达标的组合。

**`docs/milestones` 是唯一依据**：spec 文件由里程碑任务卡镜像生成，施工以 `docs/milestones` 为准，两者冲突时以 `docs/milestones` 为准；规矩以根目录 `AGENTS.md` 为准。
