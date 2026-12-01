# Requirements: Instant Open Web (`instant-open-web`)

## Introduction
Improve perceived and actual open latency when selecting a mail thread in the Unifold web client (`web/`). Currently, clicking a thread shows `0 封` ("0 messages") and `（无主题）` ("(No subject)") with a full skeleton until `GET /api/v1/threads/{id}` resolves, and no prefetching or bounded thread caching is performed.

## Requirements

### Requirement 1: Instant Header from List Summary
**User Story:** As a user clicking an email in the inbox, I want to see the subject, sender, and message count immediately without placeholder fallbacks, so the reader feels responsive and free of layout shift.

#### Acceptance Criteria
1. WHEN a thread is selected from the message list (desktop `InboxPage` or mobile `MobileMailNav`) and `GET /api/v1/threads/{id}` is pending, THE `ThreadReader` SHALL render the subject, sender name/address, and message count immediately from the list item `MessageSummary`.
2. WHILE `GET /api/v1/threads/{id}` is pending, THE `ThreadReader` SHALL NOT render `0 封` (zero message count) or `（无主题）` (no-subject fallback).
3. WHEN `GET /api/v1/threads/{id}` is pending, THE `ThreadReader` SHALL display the loading skeleton only in the message body area below the header.
4. WHEN `GET /api/v1/threads/{id}` resolves with a thread whose subject is empty, THE `ThreadReader` SHALL display the localized no-subject fallback (`mail.thread.noSubject`).
5. WHEN `GET /api/v1/threads/{id}` resolves, THE `ThreadReader` SHALL swap in the loaded thread details without layout shift.

### Requirement 2: Safe GET-Only Prefetching
**User Story:** As a user browsing my inbox, I want likely-to-be-opened threads to be prefetched in the background without side effects, so opening them is instantaneous.

#### Acceptance Criteria
1. WHEN the message list renders with items, THE `MessageList` SHALL prefetch the first screen of threads (up to 12 unique threads) with a maximum concurrency of 2.
2. WHEN a user hovers a message row (`pointerenter`), THE `MessageRow` SHALL schedule a prefetch after ~100ms and cancel it on `pointerleave` if the pointer leaves before 100ms.
3. WHEN a user focuses a message row via keyboard (`focus`), THE `MessageRow` SHALL trigger a prefetch for that thread.
4. WHEN a thread is opened (`activeThreadId` is set), THE `MessageList` SHALL prefetch the immediately previous and next threads in the list.
5. WHILE `document.hidden` is `true` OR `navigator.connection.saveData` is `true`, THE prefetcher SHALL skip all prefetch requests.
6. WHEN a thread is already cached or currently in flight, THE prefetcher SHALL skip duplicate prefetch requests.
7. WHEN a thread is prefetched, THE client SHALL only issue `GET /api/v1/threads/{id}` and SHALL NOT mark the thread as read.

### Requirement 3: Bounded In-Memory Thread Cache
**User Story:** As a user switching between emails on a 1GB RAM target, I want recently viewed and prefetched threads to be cached in memory with a strict upper bound, so revisiting threads is instant without unbounded memory growth.

#### Acceptance Criteria
1. THE `ThreadReader` and prefetcher SHALL use the stable React Query key `['thread', threadId]` (and use `refetch()` for retries rather than changing the query key).
2. THE thread query cache SHALL keep entries for 30 minutes (`gcTime: 30 * 60_000`) and treat data as fresh for 60 seconds (`staleTime: 60_000`), showing cached data immediately and revalidating in the background only when older than 60 seconds.
3. WHEN the number of cached `['thread', *]` queries exceeds 60, THE cache manager SHALL evict the oldest inactive thread queries (LRU) so at most 60 thread entries remain.
