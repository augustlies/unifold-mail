---
inclusion: always
---

# 防屎山规矩（引用 AGENTS.md「防屎山规矩」一节）

规矩原文见根目录 `AGENTS.md` 的「防屎山规矩（2026-11-10 起，所有卡适用）」一节：

#[[file:AGENTS.md]]

要点：

- 拆分按业务动作命名（如 `send_validate.go`、`draft_autosave.ts`），禁止 `_part2`、`_2`、`_ext`、`misc`、`common2`、`helper2`、`utils2` 这类无意义文件名。
- 确实拆不开、硬拆会更乱时，不要乱砍：停下输出 BLOCKED 说明原因，由任务卡加一行「350 行豁免：`路径`（原因）」，该文件放宽到 500 行。
- 没有任务卡里的豁免行，任何文件都不得越过 350 行。
