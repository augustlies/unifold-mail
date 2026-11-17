// @vitest-environment jsdom
import type { MessageDetail, MessageSummary, ThreadDetail, UnifoldClient } from '@unifold/shared'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MessageRow } from '../components/MessageRow'
import { ThreadReader } from '../components/ThreadReader'
import {
  MAX_THREAD_CACHE_ENTRIES,
  enforceThreadCacheLimit,
  prefetchAdjacentThreads,
  prefetchFirstScreen,
  prefetchThread,
} from './threadPrefetch'

const NOW = 1_760_000_000

function makeSummary(id: string, threadId: string, subject = '测试主题'): MessageSummary {
  return {
    id,
    user_id: 'u1',
    account_id: 'acc-1',
    folder_id: 'f-1',
    remote_uid: 1,
    modseq: 1,
    message_id: `<${id}@example.test>`,
    x_gm_msgid: '',
    x_gm_thrid: '',
    thread_id: threadId,
    in_reply_to: '',
    references_header: '',
    subject,
    from_name: '发件人甲',
    from_address: 'sender@example.test',
    to_json: '["me@example.test"]',
    cc_json: '[]',
    bcc_json: '[]',
    reply_to_json: '',
    snippet: '摘要内容',
    body_fetched: true,
    is_read: false,
    is_starred: false,
    is_answered: false,
    is_draft: false,
    has_attachments: false,
    attachment_names: '',
    size_bytes: 1024,
    sent_at: NOW,
    received_at: NOW,
    created_at: NOW,
    updated_at: NOW,
    locations: [],
    thread_count: 3,
  }
}

function makeThread(threadId: string, subject: string): ThreadDetail {
  const msg: MessageDetail = {
    message: { ...makeSummary('m-1', threadId, subject) },
    body_plain: '正文',
    body_html: '<p>正文</p>',
    attachments: [],
  }
  return { thread_id: threadId, messages: [msg] }
}

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  Object.defineProperty(document, 'hidden', { configurable: true, value: false })
  Object.defineProperty(navigator, 'connection', { configurable: true, value: undefined })
})

describe('IO-02 即时头部渲染 (ThreadReader)', () => {
  it('请求挂起时立即从 summary 渲染主题、发件人与封数，绝不显示 0 封或（无主题）', () => {
    const pending = new Promise<ThreadDetail>(() => {})
    const client = { getThread: vi.fn().mockReturnValue(pending) } as unknown as UnifoldClient
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const summary = makeSummary('m-1', 'thr-1', '即时显示的主题')

    render(
      <QueryClientProvider client={qc}>
        <ThreadReader client={client} threadId="thr-1" summary={summary} />
      </QueryClientProvider>,
    )

    expect(screen.getByRole('heading', { level: 2 }).textContent).toContain('即时显示的主题')
    expect(screen.getByText('3 封')).toBeTruthy()
    expect(screen.getByText('发件人甲')).toBeTruthy()
    expect(screen.queryByText('0 封')).toBeNull()
    expect(screen.queryByText('（无主题）')).toBeNull()
    const status = screen.getByRole('status')
    expect(status).toBeTruthy()
    expect(status.querySelector('.rounded-full')).toBeNull()
  })

  it('无 summary 且请求挂起时也不显示 0 封或（无主题）', () => {
    const pending = new Promise<ThreadDetail>(() => {})
    const client = { getThread: vi.fn().mockReturnValue(pending) } as unknown as UnifoldClient
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })

    render(
      <QueryClientProvider client={qc}>
        <ThreadReader client={client} threadId="thr-1" />
      </QueryClientProvider>,
    )

    expect(screen.queryByText('0 封')).toBeNull()
    expect(screen.queryByText('（无主题）')).toBeNull()
  })

  it('加载完成后若主题确实为空才显示（无主题）', async () => {
    const client = {
      getThread: vi.fn().mockResolvedValue(makeThread('thr-1', '')),
    } as unknown as UnifoldClient
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })

    render(
      <QueryClientProvider client={qc}>
        <ThreadReader client={client} threadId="thr-1" />
      </QueryClientProvider>,
    )

    expect(await screen.findByText('（无主题）')).toBeTruthy()
  })
})

describe('IO-02 预取与有上限缓存 (threadPrefetch)', () => {
  it('首屏预取最多 12 条且并发不超过 2，且不触发标记已读', async () => {
    let inFlight = 0
    let maxInFlight = 0
    const resolvers: Array<() => void> = []

    const client = {
      getThread: vi.fn().mockImplementation((tid: string) => {
        inFlight += 1
        maxInFlight = Math.max(maxInFlight, inFlight)
        return new Promise<ThreadDetail>((resolve) => {
          resolvers.push(() => {
            inFlight -= 1
            resolve(makeThread(tid, `主题 ${tid}`))
          })
        })
      }),
      batchAction: vi.fn(),
    } as unknown as UnifoldClient

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const messages = Array.from({ length: 15 }, (_, i) => makeSummary(`m-${i}`, `thr-${i}`))

    prefetchFirstScreen(qc, client, messages)
    expect(maxInFlight).toBeLessThanOrEqual(2)

    while (resolvers.length > 0) {
      const next = resolvers.shift()
      next?.()
      await new Promise((r) => setTimeout(r, 0))
    }

    expect(client.getThread).toHaveBeenCalledTimes(12)
    expect(maxInFlight).toBeLessThanOrEqual(2)
    expect(client.batchAction).not.toHaveBeenCalled()
  })

  it('悬停 100ms 后触发预取，提前离开则取消；键盘聚焦立即预取', () => {
    vi.useFakeTimers()
    const onPrefetch = vi.fn()
    const msg = makeSummary('m-1', 'thr-1')

    render(
      <ul>
        <MessageRow
          message={msg}
          accounts={[]}
          active={false}
          onSelect={vi.fn()}
          onPrefetch={onPrefetch}
          onOpenContextMenu={vi.fn()}
        />
      </ul>,
    )

    const row = screen.getByTestId('message-row')
    fireEvent.pointerEnter(row)
    act(() => { vi.advanceTimersByTime(50) })
    fireEvent.pointerLeave(row)
    act(() => { vi.advanceTimersByTime(100) })
    expect(onPrefetch).not.toHaveBeenCalled()

    fireEvent.pointerEnter(row)
    act(() => { vi.advanceTimersByTime(100) })
    expect(onPrefetch).toHaveBeenCalledTimes(1)

    fireEvent.focus(row)
    expect(onPrefetch).toHaveBeenCalledTimes(2)
  })

  it('相邻预取只预取上一封与下一封', async () => {
    const client = {
      getThread: vi.fn().mockImplementation((tid: string) => Promise.resolve(makeThread(tid, tid))),
    } as unknown as UnifoldClient
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const messages = [
      makeSummary('m-0', 'thr-0'),
      makeSummary('m-1', 'thr-1'),
      makeSummary('m-2', 'thr-2'),
      makeSummary('m-3', 'thr-3'),
    ]

    prefetchAdjacentThreads(qc, client, messages, 'thr-1')
    await vi.waitFor(() => {
      expect(client.getThread).toHaveBeenCalledWith('thr-0')
      expect(client.getThread).toHaveBeenCalledWith('thr-2')
    })
    expect(client.getThread).not.toHaveBeenCalledWith('thr-3')
  })

  it('document.hidden 或 saveData 为 true 时跳过预取', () => {
    const client = { getThread: vi.fn().mockResolvedValue(makeThread('thr-1', 't')) } as unknown as UnifoldClient
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })

    Object.defineProperty(document, 'hidden', { configurable: true, value: true })
    prefetchThread(qc, client, 'thr-1')
    expect(client.getThread).not.toHaveBeenCalled()

    Object.defineProperty(document, 'hidden', { configurable: true, value: false })
    Object.defineProperty(navigator, 'connection', { configurable: true, value: { saveData: true } })
    prefetchThread(qc, client, 'thr-1')
    expect(client.getThread).not.toHaveBeenCalled()
  })

  it('LRU 淘汰超过 60 条的最旧线程缓存', () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    for (let i = 0; i < MAX_THREAD_CACHE_ENTRIES + 5; i += 1) {
      qc.setQueryData(['thread', `thr-${i}`], makeThread(`thr-${i}`, `主题 ${i}`), {
        updatedAt: 1_000 + i,
      })
    }

    enforceThreadCacheLimit(qc, MAX_THREAD_CACHE_ENTRIES)
    const remaining = qc.getQueryCache().findAll({ queryKey: ['thread'] })
    expect(remaining).toHaveLength(MAX_THREAD_CACHE_ENTRIES)
    expect(qc.getQueryData(['thread', 'thr-0'])).toBeUndefined()
    expect(qc.getQueryData(['thread', `thr-${MAX_THREAD_CACHE_ENTRIES + 4}`])).toBeDefined()
  })

  it('同一 threadId 在排队或请求中时重复调用 prefetchThread 不会重复入队', async () => {
    let resolveReq!: () => void
    const client = {
      getThread: vi.fn().mockImplementation(() => new Promise<ThreadDetail>((resolve) => {
        resolveReq = () => resolve(makeThread('thr-dup', '主题'))
      })),
    } as unknown as UnifoldClient
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })

    prefetchThread(qc, client, 'thr-dup')
    prefetchThread(qc, client, 'thr-dup')
    prefetchThread(qc, client, 'thr-dup')

    resolveReq()
    await new Promise((r) => setTimeout(r, 0))
    expect(client.getThread).toHaveBeenCalledTimes(1)
  })

  it('已有缓存（即使已过期 stale）时 prefetchThread 不再重新请求', () => {
    const client = {
      getThread: vi.fn().mockResolvedValue(makeThread('thr-stale', '旧主题')),
    } as unknown as UnifoldClient
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    qc.setQueryData(['thread', 'thr-stale'], makeThread('thr-stale', '旧主题'), {
      updatedAt: Date.now() - 120_000,
    })

    prefetchThread(qc, client, 'thr-stale')
    expect(client.getThread).not.toHaveBeenCalled()
  })

  it('列表刷新再次调用 prefetchFirstScreen 时，已缓存线程不会触发新的网络请求', () => {
    const client = {
      getThread: vi.fn().mockResolvedValue(makeThread('thr-0', '主题')),
    } as unknown as UnifoldClient
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const messages = Array.from({ length: 5 }, (_, i) => makeSummary(`m-${i}`, `thr-${i}`))
    for (const m of messages) {
      qc.setQueryData(['thread', m.thread_id], makeThread(m.thread_id, '已缓存'), {
        updatedAt: Date.now() - 120_000,
      })
    }

    prefetchFirstScreen(qc, client, messages)
    expect(client.getThread).not.toHaveBeenCalled()
  })
})
