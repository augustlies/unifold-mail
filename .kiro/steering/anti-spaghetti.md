---
inclusion: always
---

# Anti-spaghetti rules (refers to AGENTS.md Iron Rule 2 and Section 4A)

The original rules are in the root `AGENTS.md`: Iron Rule 2 (the 350-line limit, naming, and how to request an exemption) and "4A. Reuse and type rules":

#[[file:AGENTS.md]]

Key points:

- Name split files after the business action they perform (e.g. `send_validate.go`, `draft_autosave.ts`). Meaningless file names such as `_part2`, `_2`, `_ext`, `misc`, `common2`, `helper2`, `utils2` are forbidden.
- If a file genuinely cannot be split, or forcing a split would make it messier, do not hack it apart: stop and output `BLOCKED: 申请 350 行豁免 <路径>（原因）` (request a 350-line exemption for <path> (reason)). The task card then adds the line 「350 行豁免：`路径`（原因）」 (350-line exemption: `path` (reason)), and that file's limit is relaxed to 500 lines.
- Without an exemption line in the task card, no file may exceed 350 lines.
