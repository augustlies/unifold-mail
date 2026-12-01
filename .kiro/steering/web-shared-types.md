---
inclusion: fileMatch
fileMatchPattern: 'web/**/*.{ts,tsx}'
---

# web/ types always come from @unifold/shared

- `web/` must not define its own API data types (request, response or entity `interface` / `type`). Always import them from `@unifold/shared` (`packages/shared`).
- If the shared package is missing a type, add it to the shared package as the task card says, then import it on the web side. Do not write a local copy in web first.
- The shared package entry point and client methods are here:

#[[file:packages/shared/src/api-client/index.ts]]

The original rule is item 2 of "4A. Reuse and type rules" in `AGENTS.md`:

#[[file:AGENTS.md]]
