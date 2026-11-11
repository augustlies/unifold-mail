---
inclusion: fileMatch
fileMatchPattern: 'web/**/*.{ts,tsx}'
---

# web/ 类型统一从 @unifold/shared 引用

- `web/` 里禁止自定义 API 数据类型（请求、响应、实体的 `interface` / `type`），一律从 `@unifold/shared`（`packages/shared`）引用。
- 共享包缺类型时，按任务卡在共享包里补，再在 web 侧引用；不要在 web 里先写一份本地类型。
- 共享包入口与客户端方法见：

#[[file:packages/shared/src/api-client/index.ts]]

规矩原文见 `AGENTS.md`「4A. 复用与类型规矩」第 2 条：

#[[file:AGENTS.md]]
