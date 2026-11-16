// @vitest-environment jsdom
import { QueryClient, QueryClientProvider, type InfiniteData } from '@tanstack/react-query'
import type { MessageList, MessageSummary, ThreadDetail, UnifoldClient } from '@unifold/shared'
import { cleanup, render, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useMarkThreadRead } from './useMarkThreadRead'

function summary(id: string, isRead: boolean): MessageSummary {
  return {
    id,
    account_id: 'acc-1',
    folder_id: 'fld-1',
    thread_id: 'thr-1',
    from_address: 'a@example.com',
    from_name: 'Alice',
    subject: 'Hello',
    snippet: 'Snippet',
    received_at: 1_700_000_000_000,
    sent_at: 1_700_000_000_000,
    is_read: isRead,
    is_starred: false,
    has_attachments: false,
    thread_count: 1,
  } as unknown as MessageSummary
}

function makeThread(items: Array<{ id: string; isRead: boolean }>): ThreadDetail {
  return {
    thread_id: 'thr-1',
    messages: items.map((item) => ({
      message: summary(item.id, item.isRead),
      attachments: [],
    })) as unknown as ThreadDetail['messages'],
  }
}

function Harness({ client, thread }: { client: UnifoldClient; thread?: ThreadDetail }) {
  useMarkThreadRead(client, thread)
  return null
}

describe('useMarkThreadRead', () => {
  afterEach(() => {
    cleanup()
  })

  it('会话含 2 封未读 1 封已读时只发一次 batchAction 并立即更新列表缓存，重渲染不重复发', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    qc.setQueryData<InfiniteData<MessageList>>(['messages', { folderRole: 'inbox' }], {
      pages: [{ messages: [summary('a', false), summary('b', false), summary('c', true)], total: 3, next_cursor: '', engine: 'fts5' }],
      pageParams: [''],
    })
    const batchAction = vi.fn().mockResolvedValue({ updated: 2 })
    const client = { batchAction } as unknown as UnifoldClient
    const thread = makeThread([
      { id: 'a', isRead: false },
      { id: 'b', isRead: false },
      { id: 'c', isRead: true },
    ])

    const { rerender } = render(
      <QueryClientProvider client={qc}>
        <Harness client={client} thread={thread} />
      </QueryClientProvider>,
    )

    await waitFor(() => expect(batchAction).toHaveBeenCalledTimes(1))
    expect(batchAction).toHaveBeenCalledWith(['a', 'b'], 'mark_read')

    const cached = qc.getQueryData<InfiniteData<MessageList>>(['messages', { folderRole: 'inbox' }])
    expect(cached?.pages[0]?.messages.map((m) => m.is_read)).toEqual([true, true, true])

    rerender(
      <QueryClientProvider client={qc}>
        <Harness client={client} thread={{ ...thread }} />
      </QueryClientProvider>,
    )
    expect(batchAction).toHaveBeenCalledTimes(1)
  })

  it('batchAction 失败时回滚列表缓存且不抛错', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    qc.setQueryData<InfiniteData<MessageList>>(['messages', { folderRole: 'inbox' }], {
      pages: [{ messages: [summary('a', false)], total: 1, next_cursor: '', engine: 'fts5' }],
      pageParams: [''],
    })
    const batchAction = vi.fn().mockRejectedValue(new Error('network error'))
    const client = { batchAction } as unknown as UnifoldClient
    const thread = makeThread([{ id: 'a', isRead: false }])

    render(
      <QueryClientProvider client={qc}>
        <Harness client={client} thread={thread} />
      </QueryClientProvider>,
    )

    await waitFor(() => expect(batchAction).toHaveBeenCalledTimes(1))
    await waitFor(() => {
      const cached = qc.getQueryData<InfiniteData<MessageList>>(['messages', { folderRole: 'inbox' }])
      expect(cached?.pages[0]?.messages[0]?.is_read).toBe(false)
    })
  })

  it('batchAction 失败后清除已发标记，关闭再打开同一会话会重试', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    qc.setQueryData<InfiniteData<MessageList>>(['messages', { folderRole: 'inbox' }], {
      pages: [{ messages: [summary('a', false)], total: 1, next_cursor: '', engine: 'fts5' }],
      pageParams: [''],
    })
    const batchAction = vi
      .fn()
      .mockRejectedValueOnce(new Error('network error'))
      .mockResolvedValueOnce({ updated: 1 })
    const client = { batchAction } as unknown as UnifoldClient
    const thread = makeThread([{ id: 'a', isRead: false }])

    const { rerender } = render(
      <QueryClientProvider client={qc}>
        <Harness client={client} thread={thread} />
      </QueryClientProvider>,
    )

    await waitFor(() => expect(batchAction).toHaveBeenCalledTimes(1))
    await waitFor(() => {
      const cached = qc.getQueryData<InfiniteData<MessageList>>(['messages', { folderRole: 'inbox' }])
      expect(cached?.pages[0]?.messages[0]?.is_read).toBe(false)
    })

    rerender(
      <QueryClientProvider client={qc}>
        <Harness client={client} thread={undefined} />
      </QueryClientProvider>,
    )
    rerender(
      <QueryClientProvider client={qc}>
        <Harness client={client} thread={makeThread([{ id: 'a', isRead: false }])} />
      </QueryClientProvider>,
    )

    await waitFor(() => expect(batchAction).toHaveBeenCalledTimes(2))
    const cached = qc.getQueryData<InfiniteData<MessageList>>(['messages', { folderRole: 'inbox' }])
    expect(cached?.pages[0]?.messages[0]?.is_read).toBe(true)
  })

  it('请求未完成时卸载组件，失败后仍会回滚缓存', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    qc.setQueryData<InfiniteData<MessageList>>(['messages', { folderRole: 'inbox' }], {
      pages: [{ messages: [summary('a', false)], total: 1, next_cursor: '', engine: 'fts5' }],
      pageParams: [''],
    })
    let rejectRequest!: (err: Error) => void
    const batchAction = vi.fn(
      () =>
        new Promise<{ updated: number }>((_, reject) => {
          rejectRequest = reject
        }),
    )
    const client = { batchAction } as unknown as UnifoldClient
    const thread = makeThread([{ id: 'a', isRead: false }])

    const { unmount } = render(
      <QueryClientProvider client={qc}>
        <Harness client={client} thread={thread} />
      </QueryClientProvider>,
    )

    await waitFor(() => expect(batchAction).toHaveBeenCalledTimes(1))
    expect(
      qc.getQueryData<InfiniteData<MessageList>>(['messages', { folderRole: 'inbox' }])?.pages[0]?.messages[0]?.is_read,
    ).toBe(true)

    unmount()
    rejectRequest(new Error('network error'))

    await waitFor(() => {
      const cached = qc.getQueryData<InfiniteData<MessageList>>(['messages', { folderRole: 'inbox' }])
      expect(cached?.pages[0]?.messages[0]?.is_read).toBe(false)
    })
  })

  it('messages 前缀下混入非分页缓存时打开未读会话不崩，失败回滚也跳过它', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    qc.setQueryData<InfiniteData<MessageList>>(['messages', { folderRole: 'inbox' }], {
      pages: [{ messages: [summary('a', false)], total: 1, next_cursor: '', engine: 'fts5' }],
      pageParams: [''],
    })
    qc.setQueryData(['messages', 'verification-codes'], { codes: [{ code: '934509' }] })
    const batchAction = vi.fn().mockRejectedValue(new Error('network error'))
    const client = { batchAction } as unknown as UnifoldClient
    const thread = makeThread([{ id: 'a', isRead: false }])

    render(
      <QueryClientProvider client={qc}>
        <Harness client={client} thread={thread} />
      </QueryClientProvider>,
    )

    await waitFor(() => expect(batchAction).toHaveBeenCalledTimes(1))
    await waitFor(() => {
      const cached = qc.getQueryData<InfiniteData<MessageList>>(['messages', { folderRole: 'inbox' }])
      expect(cached?.pages[0]?.messages[0]?.is_read).toBe(false)
    })
    expect(qc.getQueryData(['messages', 'verification-codes'])).toEqual({ codes: [{ code: '934509' }] })
  })
})
