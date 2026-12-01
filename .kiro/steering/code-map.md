---
inclusion: always
---

# Code map (refers to CODE_MAP.md)

Read the root code map before starting work, so you don't reinvent existing helpers:

#[[file:CODE_MAP.md]]

Requirements:

- The first step of any task is to read `CODE_MAP.md` and check whether ready-made functions already exist for authentication, error responses, JSON reading/writing, database calls, mail parsing/sanitizing, event publishing, and so on.
- If a ready-made helper exists, you must reuse it instead of writing another one. If you really do need to write something new, explain why the existing functions don't fit.
- When you add a public function, add a line for it in the matching place in `CODE_MAP.md` (file path + function name + a one-sentence purpose).
