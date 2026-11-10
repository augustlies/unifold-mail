# .kiro —— Kiro 工作区配置

本目录只放 Kiro 的配置与镜像文档，**不复制**仓库既有规矩的正文。

- `steering/`：常驻上下文。`project-rules.md`、`code-map.md`、`anti-spaghetti.md` 为 `inclusion: always`，用 `#[[file:...]]` 引用 `AGENTS.md` / `CODE_MAP.md`；`web-shared-types.md` 只在编辑 `web/**/*.{ts,tsx}` 时生效，要求 API 类型一律从 `@unifold/shared` 引用。
- `specs/`：把 `docs/milestones` 里尚未完成的任务卡镜像成 Kiro spec（`requirements.md` / `design.md` / `tasks.md`）。当前有 `m3-remaining`、`m4-agent-core`、`m4-web-console` 三个目录。
- `hooks/`：`run-tests-on-save.kiro.hook` 在保存后端 Go 或前端 TS/TSX 文件后，让 agent 对改动所在部分跑相关测试并报告失败用例。

**`docs/milestones` 是唯一依据**：spec 文件由里程碑任务卡镜像生成，施工以 `docs/milestones` 为准，两者冲突时以 `docs/milestones` 为准；规矩以根目录 `AGENTS.md` 为准。
