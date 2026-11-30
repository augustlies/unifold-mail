// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { Account, MessageSummary, UnifoldClient } from '@unifold/shared'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { setLocalePreference } from '../appI18n'
import { MessageList } from './MessageList'

const ACCOUNT = {
  id: 'acc-1',
  email_address: 'me@example.com',
  display_name: 'Me',
  color: '#2f6fed',
} as unknown as Account

const MESSAGE = {
  id: 'msg-1',
  account_id: 'acc-1',
  folder_id: 'fld-1',
  thread_id: 'thr-1',
  from_address: 'a@example.com',
  from_name: 'Alice',
  subject: 'Hello',
  snippet: 'Snippet',
  received_at: 1_700_000_000_000,
  sent_at: 1_700_000_000_000,
  is_read: false,
  is_starred: false,
  has_attachments: false,
  thread_count: 1,
} as unknown as MessageSummary

function fakeClient(messages: MessageSummary[] = [MESSAGE]) {
  return {
    listMessages: vi.fn().mockResolvedValue({
      messages,
      total: messages.length,
      next_cursor: '',
      engine: 'fts5',
    }),
  } as unknown as UnifoldClient
}

describe('MessageList 标题、复数与切换清除搜索', () => {
  afterEach(() => {
    cleanup()
    setLocalePreference('system')
  })

  it('shows loading before the first response, an error on failure, and zero only for a successful empty result', async () => {
    setLocalePreference('zh-CN')
    let resolveList!: (value: { messages: MessageSummary[]; total: number; next_cursor: string }) => void
    const pending = { listMessages: vi.fn(() => new Promise((resolve) => { resolveList = resolve })) } as unknown as UnifoldClient
    const renderList = (client: UnifoldClient) => {
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
      return render(
        <QueryClientProvider client={qc}>
          <MessageList client={client} accounts={[ACCOUNT]} selection={{ accountId: 'all', folderRole: 'inbox', folderId: '' }}
            searchQuery="" remoteSearch={false} unreadOnly={false} activeThreadId={null}
            onSelectThread={vi.fn()} />
        </QueryClientProvider>,
      )
    }
    const view = renderList(pending)
    expect(screen.getByRole('status')).toBeTruthy()
    expect(screen.queryByText('共 0 封')).toBeNull()
    await act(async () => resolveList({ messages: [], total: 0, next_cursor: '' }))
    expect(await screen.findByText('共 0 封')).toBeTruthy()
    view.unmount()

    const errorClient = { listMessages: vi.fn().mockRejectedValue(new Error('offline')) } as unknown as UnifoldClient
    const failed = renderList(errorClient)
    expect(await screen.findByRole('alert')).toBeTruthy()
    expect(screen.queryByText('共 0 封')).toBeNull()
    failed.unmount()
  })

  it('shows the current count and a more-results hint for inexact search totals', async () => {
    setLocalePreference('zh-CN')
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const client = { listMessages: vi.fn().mockResolvedValue({
      messages: [], total: 0, total_exact: false, has_more: false, next_cursor: '',
    }) } as unknown as UnifoldClient
    render(
      <QueryClientProvider client={qc}>
        <MessageList client={client} accounts={[ACCOUNT]} selection={{ accountId: 'all', folderRole: 'inbox', folderId: '' }}
          searchQuery="合同" remoteSearch={false} unreadOnly={false} activeThreadId={null}
          onSelectThread={vi.fn()} />
      </QueryClientProvider>,
    )
    expect(await screen.findByText('当前显示 0 封，可能还有更多')).toBeTruthy()
  })

  it('打开「已发送」时标题显示「已发送」/ Sent，英文 1 条显示 1 message', async () => {
    setLocalePreference('zh-CN')
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const { rerender } = render(
      <QueryClientProvider client={qc}>
        <MessageList client={fakeClient()} accounts={[ACCOUNT]}
          selection={{ accountId: 'acc-1', folderRole: 'sent', folderId: 'fld-sent' }}
          searchQuery="" remoteSearch={false} unreadOnly={false}
          activeThreadId={null} onSelectThread={vi.fn()} />
      </QueryClientProvider>,
    )
    expect(screen.getByRole('heading', { name: '已发送' })).toBeTruthy()
    expect(await screen.findByText('共 1 封')).toBeTruthy()

    setLocalePreference('en-US')
    rerender(
      <QueryClientProvider client={qc}>
        <MessageList client={fakeClient()} accounts={[ACCOUNT]}
          selection={{ accountId: 'acc-1', folderRole: 'sent', folderId: 'fld-sent' }}
          searchQuery="" remoteSearch={false} unreadOnly={false}
          activeThreadId={null} onSelectThread={vi.fn()} />
      </QueryClientProvider>,
    )
    expect(screen.getByRole('heading', { name: 'Sent' })).toBeTruthy()
    expect(await screen.findByText('1 message')).toBeTruthy()
  })

  it('切换文件夹时派发 unifold:clear-search 事件', () => {
    const onClear = vi.fn()
    window.addEventListener('unifold:clear-search', onClear)
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const { rerender } = render(
      <QueryClientProvider client={qc}>
        <MessageList client={fakeClient()} accounts={[ACCOUNT]}
          selection={{ accountId: 'acc-1', folderRole: 'inbox', folderId: 'fld-1' }}
          searchQuery="发票" remoteSearch={false} unreadOnly={false}
          activeThreadId={null} onSelectThread={vi.fn()} />
      </QueryClientProvider>,
    )

    rerender(
      <QueryClientProvider client={qc}>
        <MessageList client={fakeClient()} accounts={[ACCOUNT]}
          selection={{ accountId: 'acc-1', folderRole: 'sent', folderId: 'fld-2' }}
          searchQuery="发票" remoteSearch={false} unreadOnly={false}
          activeThreadId={null} onSelectThread={vi.fn()} />
      </QueryClientProvider>,
    )
    expect(onClear).toHaveBeenCalledTimes(1)
    window.removeEventListener('unifold:clear-search', onClear)
  })

  it('选中智能分类时将 category 传入 listMessages 请求且不传 folderRole', async () => {
    setLocalePreference('zh-CN')
    const client = fakeClient()
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={qc}>
        <MessageList client={client} accounts={[ACCOUNT]}
          selection={{ accountId: 'all', folderRole: '', folderId: '', category: 'billing' }}
          searchQuery="" remoteSearch={false} unreadOnly={false}
          activeThreadId={null} onSelectThread={vi.fn()} />
      </QueryClientProvider>,
    )
    expect(screen.getByRole('heading', { name: '账单订单' })).toBeTruthy()
    await waitFor(() => expect(client.listMessages).toHaveBeenCalledWith(expect.objectContaining({
      accountId: 'all',
      folderRole: undefined,
      category: 'billing',
    })))
  })

  it('单邮箱分类筛选同时带 folderRole 与 category，标题仍是文件夹名', async () => {
    setLocalePreference('zh-CN')
    const client = fakeClient()
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={qc}>
        <MessageList client={client} accounts={[ACCOUNT]}
          selection={{ accountId: 'acc-1', folderRole: 'inbox', folderId: 'fld-1', category: 'otp' }}
          searchQuery="" remoteSearch={false} unreadOnly={false}
          activeThreadId={null} onSelectThread={vi.fn()} />
      </QueryClientProvider>,
    )
    expect(screen.getByRole('heading', { name: '收件箱' })).toBeTruthy()
    await waitFor(() => expect(client.listMessages).toHaveBeenCalledWith(expect.objectContaining({
      accountId: 'acc-1',
      folderRole: 'inbox',
      folderId: 'fld-1',
      category: 'otp',
    })))
  })

  it('有 AI 分类的卡片显示小分类标，未分类不显示', async () => {
    setLocalePreference('zh-CN')
    const categorized = { ...MESSAGE, ai_category: 'billing' as const }
    const uncategorized = { ...MESSAGE, id: 'msg-2', thread_id: 'thr-2', ai_category: '' as const }
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={qc}>
        <MessageList client={fakeClient([categorized, uncategorized])} accounts={[ACCOUNT]}
          selection={{ accountId: 'acc-1', folderRole: 'inbox', folderId: 'fld-1' }}
          searchQuery="" remoteSearch={false} unreadOnly={false}
          activeThreadId={null} onSelectThread={vi.fn()} />
      </QueryClientProvider>,
    )
    const badges = await screen.findAllByTestId('category-badge')
    expect(badges).toHaveLength(1)
    expect(badges[0]?.textContent).toBe('账单订单')
  })

  it('未读行圆点有 role="img"、aria-label「未读」与 title，已读行不渲染圆点', async () => {
    setLocalePreference('zh-CN')
    const readMsg = { ...MESSAGE, id: 'msg-2', thread_id: 'thr-2', is_read: true }
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={qc}>
        <MessageList client={fakeClient([MESSAGE, readMsg])} accounts={[ACCOUNT]}
          selection={{ accountId: 'all', folderRole: 'inbox', folderId: '' }}
          searchQuery="" remoteSearch={false} unreadOnly={false}
          activeThreadId={null} onSelectThread={vi.fn()} />
      </QueryClientProvider>,
    )
    const dot = await screen.findByTestId('unread-dot')
    expect(dot.getAttribute('role')).toBe('img')
    expect(dot.getAttribute('aria-label')).toBe('未读')
    expect(dot.getAttribute('title')).toBe('未读')
    expect(screen.getAllByTestId('unread-dot')).toHaveLength(1)
  })

  it('选中行凸起为白瓷瓷砖（rounded-row + 釉面厚边阴影），且列表行一律无 backdrop-blur', async () => {
    setLocalePreference('zh-CN')
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const renderList = (activeThreadId: string | null) => (
      <QueryClientProvider client={qc}>
        <MessageList client={fakeClient()} accounts={[ACCOUNT]}
          selection={{ accountId: 'acc-1', folderRole: 'inbox', folderId: 'fld-1' }}
          searchQuery="" remoteSearch={false} unreadOnly={false}
          activeThreadId={activeThreadId} onSelectThread={vi.fn()} />
      </QueryClientProvider>
    )
    const { container, rerender } = render(renderList(null))

    // 普通行安静平铺：圆角行槽但没有凸起阴影。
    const row = await screen.findByTestId('message-row')
    expect(row.className).toContain('rounded-row')
    expect(row.className).not.toContain('shadow-porcelain-raised')
    expect(row.getAttribute('aria-pressed')).toBe('false')

    // 选中行抬升为凸起白瓷瓷砖：白瓷面 + 厚边阴影 + 1.5px 轻浮起。
    rerender(renderList('thr-1'))
    await waitFor(() => expect(screen.getByTestId('message-row').className).toContain('shadow-porcelain-raised'))
    const raised = screen.getByTestId('message-row')
    expect(raised.className).toContain('bg-porcelain-raised')
    expect(raised.className).toContain('-translate-y-[1.5px]')
    expect(raised.getAttribute('aria-pressed')).toBe('true')

    // 滚动槽留出内边距，凸起瓷砖的暖灰落影不被裁切；行内绝不使用 backdrop-filter。
    const list = container.querySelector('ul')
    expect(list?.className).toContain('px-2.5')
    expect(list?.className).toContain('py-2')
    expect(container.querySelectorAll('[class*="backdrop"]')).toHaveLength(0)
  })

  it('长按 500ms 弹菜单且不打开邮件，短按照常打开邮件', async () => {
    setLocalePreference('zh-CN')
    const onSelectThread = vi.fn()
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={qc}>
        <MessageList client={fakeClient()} accounts={[ACCOUNT]}
          selection={{ accountId: 'acc-1', folderRole: 'inbox', folderId: 'fld-1' }}
          searchQuery="" remoteSearch={false} unreadOnly={false}
          activeThreadId={null} onSelectThread={onSelectThread} />
      </QueryClientProvider>,
    )

    const rowBtn = await screen.findByRole('button', { name: /Hello/ })

    vi.useFakeTimers()
    try {
      fireEvent.touchStart(rowBtn, { touches: [{ clientX: 50, clientY: 60 }], changedTouches: [{ clientX: 50, clientY: 60 }] })
      act(() => {
        vi.advanceTimersByTime(500)
      })
      fireEvent.touchEnd(rowBtn)
      fireEvent.click(rowBtn)
    } finally {
      vi.useRealTimers()
    }

    expect(onSelectThread).not.toHaveBeenCalled()
    expect(await screen.findByText('改分类')).toBeTruthy()

    // 短按（<500ms）照常打开邮件
    fireEvent.touchStart(rowBtn, { touches: [{ clientX: 50, clientY: 60 }], changedTouches: [{ clientX: 50, clientY: 60 }] })
    fireEvent.touchEnd(rowBtn)
    fireEvent.click(rowBtn)
    expect(onSelectThread).toHaveBeenCalledWith('thr-1')
  })
})
