// @vitest-environment jsdom
import '../testing/resizeObserverStub'
import type { ParsedEvent, UnifoldClient } from '@unifold/shared'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { InboxPage } from '../pages/InboxPage'
import { showSystemNotification } from '../pwa/registerServiceWorker'
import { useNewMailNotifications } from './useNewMailNotifications'

vi.mock('../pwa/registerServiceWorker', () => ({
  showSystemNotification: vi.fn().mockResolvedValue(true),
  registerServiceWorker: vi.fn().mockResolvedValue(null),
}))

const notify = vi.mocked(showSystemNotification)
const AT = '2026-11-11T08:00:00Z'

let visibility: DocumentVisibilityState = 'hidden'

function frame(type: ParsedEvent['data']['type'], extra: Partial<ParsedEvent['data']> = {}): ParsedEvent {
  return { type, data: { type, at: AT, ...extra } }
}

/** 记下 subscribeEvents 的回调，测试里手动推事件。 */
function eventClient() {
  let handler: ((event: ParsedEvent) => void) | undefined
  const close = vi.fn()
  const client = {
    subscribeEvents: vi.fn((onEvent: (event: ParsedEvent) => void) => {
      handler = onEvent
      return { close }
    }),
  } as unknown as UnifoldClient
  const emit = (event: ParsedEvent) => act(() => handler?.(event))
  return { client, emit, close }
}

function wrapperFor(queryClient: QueryClient) {
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  )
}

function newQueryClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } })
}

beforeEach(() => {
  visibility = 'hidden'
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility })
  notify.mockClear()
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  window.history.replaceState({}, '', '/')
})

describe('useNewMailNotifications', () => {
  it('页面隐藏时新邮件与待审批各弹一次，url 指向对应视图', () => {
    const queryClient = newQueryClient()
    queryClient.setQueryData(['accounts'], {
      accounts: [{ id: 'acc-1', email_address: 'me@gmail.com' }], total: 1,
    })
    const { client, emit } = eventClient()
    renderHook(() => useNewMailNotifications(client), { wrapper: wrapperFor(queryClient) })

    const mail = frame('message.new', { account_id: 'acc-1', thread_id: 't1', data: { source: 'idle' } })
    const approval = frame('approval.pending', {
      account_id: 'acc-1', data: { approval_id: 'ap-1', subject: '周报', from_address: 'me@gmail.com' },
    })
    emit(mail)
    emit(approval)
    // 同一 tag 重复到达（例如重连补发）不再弹。
    emit(mail)
    emit(approval)

    expect(notify).toHaveBeenCalledTimes(2)
    expect(notify).toHaveBeenNthCalledWith(1, {
      title: '收到新邮件', body: 'me@gmail.com', url: '/?view=inbox&thread=t1', tag: 'mail:t1',
    })
    expect(notify).toHaveBeenNthCalledWith(2, {
      title: 'AI 发信待确认', body: '周报', url: '/?view=approvals&approval=ap-1', tag: 'approval:ap-1',
    })
  })

  it('新邮件事件不带 thread_id 且无邮箱缓存时只跳收件箱，正文留空', () => {
    const { client, emit } = eventClient()
    renderHook(() => useNewMailNotifications(client), { wrapper: wrapperFor(newQueryClient()) })
    emit(frame('message.new', { account_id: 'acc-9', data: { source: 'idle' } }))
    expect(notify).toHaveBeenCalledTimes(1)
    expect(notify).toHaveBeenCalledWith({
      title: '收到新邮件', body: '', url: '/?view=inbox', tag: 'mail:acc-9:' + AT,
    })
  })

  it('待审批缺主题时只放发件地址，主题与地址都缺时正文留空', () => {
    const { client, emit } = eventClient()
    renderHook(() => useNewMailNotifications(client), { wrapper: wrapperFor(newQueryClient()) })
    emit(frame('approval.pending', { data: { approval_id: 'ap-2', from_address: 'bot@gmail.com' } }))
    emit(frame('approval.pending', { data: { approval_id: 'ap-3' } }))
    expect(notify).toHaveBeenCalledTimes(2)
    expect(notify).toHaveBeenNthCalledWith(1, expect.objectContaining({ body: 'bot@gmail.com', tag: 'approval:ap-2' }))
    expect(notify).toHaveBeenNthCalledWith(2, {
      title: 'AI 发信待确认', body: '', url: '/?view=approvals&approval=ap-3', tag: 'approval:ap-3',
    })
  })

  it('页面可见时不弹', () => {
    visibility = 'visible'
    const { client, emit } = eventClient()
    renderHook(() => useNewMailNotifications(client), { wrapper: wrapperFor(newQueryClient()) })
    emit(frame('message.new', { thread_id: 't1', data: { source: 'idle' } }))
    emit(frame('approval.pending', { data: { approval_id: 'ap-1' } }))
    expect(notify).not.toHaveBeenCalled()
  })

  it('发信副本（无 source）与其它事件不弹', () => {
    const { client, emit } = eventClient()
    renderHook(() => useNewMailNotifications(client), { wrapper: wrapperFor(newQueryClient()) })
    emit(frame('message.new', { thread_id: 't2' }))
    emit(frame('message.updated', { data: { source: 'idle' } }))
    emit(frame('approval.approved', { data: { approval_id: 'ap-1' } }))
    expect(notify).not.toHaveBeenCalled()
  })

  it('卸载时关闭订阅；enabled 为 false 时不订阅', () => {
    const first = eventClient()
    const { unmount } = renderHook(() => useNewMailNotifications(first.client), {
      wrapper: wrapperFor(newQueryClient()),
    })
    unmount()
    expect(first.close).toHaveBeenCalledTimes(1)

    const second = eventClient()
    renderHook(() => useNewMailNotifications(second.client, false), { wrapper: wrapperFor(newQueryClient()) })
    expect(second.client.subscribeEvents).not.toHaveBeenCalled()
  })

  it('requestPermission 只在调用时请求权限并更新状态', async () => {
    const requestPermission = vi.fn().mockResolvedValue('granted')
    vi.stubGlobal('Notification', { permission: 'default', requestPermission })
    const { client } = eventClient()
    const { result } = renderHook(() => useNewMailNotifications(client), {
      wrapper: wrapperFor(newQueryClient()),
    })
    expect(result.current.permission).toBe('default')
    expect(requestPermission).not.toHaveBeenCalled()
    await act(() => result.current.requestPermission())
    expect(requestPermission).toHaveBeenCalledTimes(1)
    expect(result.current.permission).toBe('granted')
  })
})

describe('通知点击直达', () => {
  it('?thread=t1 打开该会话', async () => {
    window.history.replaceState({}, '', '/?view=inbox&thread=t1')
    const getThread = vi.fn().mockResolvedValue({ thread_id: 't1', messages: [] })
    const client = {
      listAccounts: vi.fn().mockResolvedValue({ accounts: [], total: 0 }),
      listFolders: vi.fn().mockResolvedValue({ folders: [], total: 0 }),
      listMessages: vi.fn().mockResolvedValue({ messages: [], next_cursor: '', total: 0 }),
      getThread,
      attachmentDownloadUrl: vi.fn(),
    } as unknown as UnifoldClient
    render(<InboxPage client={client} />, { wrapper: wrapperFor(newQueryClient()) })
    await waitFor(() => expect(getThread).toHaveBeenCalled())
    expect(getThread).toHaveBeenCalledWith('t1')
  })

  it('?view=security 打开安全中心，并显示「开启新邮件通知」按钮', async () => {
    vi.resetModules()
    vi.doMock('../auth', () => ({
      api: {
        systemStatus: vi.fn().mockResolvedValue({ master_key_unbacked_up: false }),
        subscribeEvents: vi.fn(() => ({ close: vi.fn() })),
      },
      useAuthStore: Object.assign(() => ({ phase: 'authenticated', username: 'admin', signOut: vi.fn() }), {
        getState: () => ({ checkSession: vi.fn().mockResolvedValue(undefined) }),
      }),
    }))
    vi.doMock('../pages/InboxPage', () => ({ InboxPage: () => <p>inbox-page</p> }))
    vi.doMock('../pages/AccountsPage', () => ({ AccountsPage: () => <p>accounts-page</p> }))
    vi.doMock('../pages/SecuritySettingsPage', () => ({ SecuritySettingsPage: () => <p>security-page</p> }))
    vi.doMock('../pages/LoginPage', () => ({ LoginPage: () => <p>login-page</p> }))
    vi.doMock('../components/LanguageSwitcher', () => ({ LanguageSwitcher: () => null }))
    vi.doMock('../components/InstallAppButton', () => ({ InstallAppButton: () => null }))
    const requestPermission = vi.fn().mockResolvedValue('granted')
    vi.stubGlobal('Notification', { permission: 'default', requestPermission })
    window.history.replaceState({}, '', '/?view=security&tab=approvals')
    document.body.innerHTML = '<div id="root"></div>'

    await import('../App')

    expect(await screen.findByText('security-page')).toBeTruthy()
    expect(screen.queryByText('inbox-page')).toBeNull()
    const button = screen.getByRole('button', { name: '开启新邮件通知' })
    fireEvent.click(button)
    await waitFor(() => expect(screen.queryByRole('button', { name: '开启新邮件通知' })).toBeNull())
    expect(requestPermission).toHaveBeenCalledTimes(1)
  })
})
