import type { MessageSummary, UnifoldClient } from '@unifold/shared'
import type { QueryClient } from '@tanstack/react-query'

export const THREAD_STALE_TIME_MS = 60_000
export const THREAD_GC_TIME_MS = 30 * 60_000
export const MAX_THREAD_CACHE_ENTRIES = 60
export const MAX_CONCURRENT_PREFETCH = 2
export const PREFETCH_HOVER_DELAY_MS = 100
export const FIRST_SCREEN_PREFETCH_COUNT = 12

interface PrefetchTask {
  run: () => Promise<void>
}

let activeCount = 0
const pendingQueue: PrefetchTask[] = []
const queuedThreadIds = new Set<string>()

function drainQueue() {
  while (activeCount < MAX_CONCURRENT_PREFETCH && pendingQueue.length > 0) {
    const next = pendingQueue.shift()
    if (!next) break
    activeCount += 1
    void next.run().finally(() => {
      activeCount -= 1
      drainQueue()
    })
  }
}

function enqueuePrefetch(run: () => Promise<void>) {
  pendingQueue.push({ run })
  drainQueue()
}

/** Returns false when the tab is hidden or Data Saver mode is enabled. */
export function canPrefetch(): boolean {
  if (typeof document !== 'undefined' && document.hidden) return false
  if (typeof navigator !== 'undefined') {
    const conn = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection
    if (conn?.saveData === true) return false
  }
  return true
}

/** Evicts oldest inactive ['thread', *] queries when cache exceeds maxEntries. */
export function enforceThreadCacheLimit(
  queryClient: QueryClient,
  maxEntries: number = MAX_THREAD_CACHE_ENTRIES,
): void {
  const queries = queryClient.getQueryCache().findAll({ queryKey: ['thread'] })
  if (queries.length <= maxEntries) return

  const evictable = queries
    .filter((q) => q.state.fetchStatus !== 'fetching')
    .sort((a, b) => a.state.dataUpdatedAt - b.state.dataUpdatedAt)

  let toRemove = queries.length - maxEntries
  for (const q of evictable) {
    if (toRemove <= 0) break
    queryClient.removeQueries({ queryKey: q.queryKey, exact: true })
    toRemove -= 1
  }
}

/** Prefetches a single thread detail (GET only) with concurrency <= 2. */
export function prefetchThread(
  queryClient: QueryClient,
  client: UnifoldClient,
  threadId: string,
): void {
  if (!threadId || !canPrefetch()) return
  if (typeof client.getThread !== 'function') return
  if (queuedThreadIds.has(threadId)) return

  const queryKey = ['thread', threadId] as const
  const state = queryClient.getQueryState(queryKey)
  if (state?.fetchStatus === 'fetching') return
  if (state?.data !== undefined) return

  queuedThreadIds.add(threadId)
  enqueuePrefetch(async () => {
    try {
      if (!canPrefetch()) return
      const latestState = queryClient.getQueryState(queryKey)
      if (latestState?.fetchStatus === 'fetching' || latestState?.data !== undefined) return
      await queryClient.prefetchQuery({
        queryKey,
        queryFn: () => client.getThread(threadId),
        staleTime: THREAD_STALE_TIME_MS,
        gcTime: THREAD_GC_TIME_MS,
      })
      enforceThreadCacheLimit(queryClient)
    } finally {
      queuedThreadIds.delete(threadId)
    }
  })
}

/** Prefetches the first screen of unique threads (up to limit). */
export function prefetchFirstScreen(
  queryClient: QueryClient,
  client: UnifoldClient,
  messages: MessageSummary[],
  limit: number = FIRST_SCREEN_PREFETCH_COUNT,
): void {
  if (!canPrefetch() || messages.length === 0) return
  const seen = new Set<string>()
  for (const msg of messages) {
    const tid = msg.thread_id || msg.id
    if (!tid || seen.has(tid)) continue
    seen.add(tid)
    prefetchThread(queryClient, client, tid)
    if (seen.size >= limit) break
  }
}

/** Prefetches the immediately previous and next threads around activeThreadId. */
export function prefetchAdjacentThreads(
  queryClient: QueryClient,
  client: UnifoldClient,
  messages: MessageSummary[],
  activeThreadId: string | null,
): void {
  if (!activeThreadId || !canPrefetch() || messages.length === 0) return
  const index = messages.findIndex(
    (m) => m.thread_id === activeThreadId || m.id === activeThreadId,
  )
  if (index === -1) return

  const prev = index > 0 ? messages[index - 1] : undefined
  const next = index < messages.length - 1 ? messages[index + 1] : undefined
  if (prev) prefetchThread(queryClient, client, prev.thread_id || prev.id)
  if (next) prefetchThread(queryClient, client, next.thread_id || next.id)
}
