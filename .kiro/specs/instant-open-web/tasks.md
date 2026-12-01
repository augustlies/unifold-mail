# Tasks: Instant Open Web (`instant-open-web`)

- [x] 1. Create `web/src/lib/threadPrefetch.ts` with concurrency-limited prefetching, hidden/saveData guards, and 60-entry LRU cache eviction.
- [x] 2. Update `web/src/components/ThreadReader.tsx` to accept `summary?: MessageSummary | null`, render header immediately from summary, never show `0 封` ("0 messages") or `（无主题）` ("(No subject)") while loading, use stable `['thread', threadId]` key with `staleTime: 60_000` and `gcTime: 30 * 60_000`, and use `queryClient.resetQueries` for retry.
- [x] 3. Update `web/src/pages/InboxPage.tsx` and `web/src/components/MobileMailNav.tsx` to pass `summary` to `ThreadReader`.
- [x] 4. Update `web/src/components/MessageRow.tsx` and `web/src/components/MessageList.tsx` to trigger first-screen (12), hover-intent (100ms), focus, and adjacent thread prefetching.
- [x] 5. Update `CODE_MAP.md` with new public functions/types.
- [x] 6. Add comprehensive Vitest/RTL tests for instant header, prefetching (concurrency ≤ 2, hover intent, adjacent, hidden/saveData skip, no mark-read), and LRU cache bound.
- [x] 7. Run verification suite (`@unifold/shared test`, `@unifold/web test`, `typecheck`, `build`).
