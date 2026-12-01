# Design: Instant Open Web (`instant-open-web`)

## Architecture Overview

### 1. Header-from-Summary Flow
1. `InboxPage` computes `activeMessage: MessageSummary | null` from `visibleMessages` matching `activeThreadId`.
2. `InboxPage` passes `summary={activeMessage}` to `ThreadPanel`, which forwards it to `ThreadReader`.
3. `MobileMailNav` resolves `summary` for `threadId` from the `['messages']` React Query cache (or `null` if unavailable) and passes `summary` to `ThreadReader`.
4. `ThreadReader` accepts optional `summary?: MessageSummary | null`:
   - **Header count**: `thread ? messages.length : (summary ? Math.max(1, summary.thread_count ?? 1) : null)`. When `null` (loading without summary), no `0 封` ("0 messages") is rendered.
   - **Header sender**: `latestDetail ? (latestDetail.message.from_name || latestDetail.message.from_address) : (summary ? (summary.from_name || summary.from_address) : '')`.
   - **Subject `<h2>`**: `thread ? (messages[0]?.message.subject || t('mail.thread.noSubject')) : (summary?.subject || '\u00A0')`. Using `\u00A0` when loading with an empty/missing summary preserves line height and prevents layout shift, while never showing `（无主题）` ("(No subject)") during loading.
   - **Body**: `ThreadSkeleton` is rendered only below `<h2>` while `query.isLoading` is true.

### 2. Cache & Prefetch Rules (`web/src/lib/threadPrefetch.ts`)
- **Query Key**: `['thread', threadId]` everywhere. Retry button calls `void query.refetch()`.
- **Freshness & Retention**: `staleTime = 60_000` (60s), `gcTime = 30 * 60_000` (30m).
- **LRU Bound**: `enforceThreadCacheLimit(queryClient, 60)` inspects `queryClient.getQueryCache().findAll({ queryKey: ['thread'] })`. If count > 60, it sorts inactive queries (`state.fetchStatus !== 'fetching'`) by `state.dataUpdatedAt` ascending and removes the oldest ones via `queryClient.removeQueries({ queryKey: q.queryKey, exact: true })`.
- **Prefetch Guards**:
  - `canPrefetch()` checks `document.hidden !== true` and `navigator.connection?.saveData !== true`.
  - Skips if `queryClient.getQueryState(['thread', threadId])?.fetchStatus === 'fetching'` or fresh `data` already exists.
- **Concurrency Limiter**:
  - A lightweight FIFO queue with `activeCount < 2` (`MAX_CONCURRENT_PREFETCH = 2`) ensures at most 2 concurrent `client.getThread(threadId)` calls.
- **Triggers**:
  - **First screen**: `MessageList` calls `prefetchFirstScreen(queryClient, client, messages, 12)` after list data renders.
  - **Hover / Focus**: `MessageRow` schedules `onPrefetchThread(threadKey)` after `100ms` on `pointerenter` (cancelled on `pointerleave`) and immediately on `focus`.
  - **Adjacent**: `MessageList` calls `prefetchAdjacentThreads(queryClient, client, messages, activeThreadId)` when `activeThreadId` changes.
- **Read-state safety**: Prefetch only calls `client.getThread(threadId)` (`GET /api/v1/threads/{id}`). `useMarkThreadRead` only runs inside `ThreadReader` for the currently displayed thread.
