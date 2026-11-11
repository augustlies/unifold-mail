---
inclusion: always
---

# 项目根规矩（引用 AGENTS.md）

本文件只是索引，规矩全文以根目录 `AGENTS.md` 为唯一依据，开工前必须完整阅读：

#[[file:AGENTS.md]]

要点速记（细节与例外一律回看原文）：

- 提交必须带 DCO 签名：`git commit -s`，格式为 Conventional Commits（`<type>(<scope>): [M<X>-T<YY>] <中文描述>`）。
- 单个 `.go` / `.ts` / `.tsx` 文件不超过 350 行，超限按职责拆分。
- 第三方依赖许可白名单：只允许 MIT / Apache-2.0 / BSD-2-Clause / BSD-3-Clause / ISC（点名例外仅 D-19 三个开发期依赖，见 AGENTS.md 铁律 1）。
- 不提交 `packages/shared/src/types/`（`make gen-api` 生成物，已 gitignore）。
- 每次只做当前任务卡的一个小任务，改完必须跑通该卡的验收命令。
