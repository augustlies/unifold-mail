// @vitest-environment jsdom
import '../testing/resizeObserverStub'
import type {
  Account, Folder, MessageDetail, MessageList, MessageSummary, ThreadDetail, UnifoldClient,
} from '@unifold/shared'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Fragment, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setLocalePreference, useLocale } from '../appI18n'
import { MailNavPanel } from './MailNavPanel'
import { InboxPage } from '../pages/InboxPage'
import { DESKTOP_MEDIA_QUERY } from './MobileMailNav'

const NOW = 1_760_000_000

function account(id: string, email: string, color: string): Account {
  return {
    id, user_id: 'u1', email_address: email, display_name: email, color, provider_code: 'custom',
    auth_type: 'password', imap_host: 'imap.example.test', imap_port: 993, imap_security: 'tls',
    imap_username: email, send_imap_id: false, receive_only: false, smtp_host: '', smtp_port: 465,
    smtp_security: 'tls', smtp_username: '', key_version: 1, sync_days: 30, sync_enabled: true,
    status: 'active', last_error: '', last_synced_at: NOW, created_at: NOW, updated_at: NOW,
  }
}

function folder(
  id: string, accountId: string, role: Folder['role'], name: string, unread: number, syncEnabled = true,
): Folder {
  return {
    id, user_id: 'u1', account_id: accountId, remote_name: name, display_name: name, role,
    sync_enabled: syncEnabled, uid_validity: 1, uid_next: 10, highest_modseq: 10,
    unread_count: unread, total_count: 10, created_at: NOW, updated_at: NOW,
  }
}

const ACCOUNTS = [
  account('acc-1', 'me@gmail.com', '#EA4335'),
  account('acc-2', 'me@school.edu.cn', '#3B82F6'),
]

const MESSAGE: MessageSummary = {
  id: 'msg-1', user_id: 'u1', account_id: 'acc-1', folder_id: 'f-1', remote_uid: 7, modseq: 3,
  message_id: '<m1@school.edu.cn>', x_gm_msgid: '', x_gm_thrid: '', thread_id: 'thr-1',
  in_reply_to: '', references_header: '', subject: '成绩单通知', from_name: '教务处',
  from_address: 'office@school.edu.cn', to_json: '[]', cc_json: '[]', bcc_json: '[]', reply_to_json: '[]',
  snippet: '请查收成绩单。', body_fetched: false, is_read: false, is_starred: false,
  is_answered: false, is_draft: false, has_attachments: false, attachment_names: '',
  size_bytes: 512, sent_at: NOW, received_at: NOW, created_at: NOW, updated_at: NOW,
  locations: [{ account_id: 'acc-1', folder_id: 'f-1', folder_role: 'inbox' }], thread_count: 1,
}

function threadDetail(): ThreadDetail {
  return {
    thread_id: 'thr-1',
    messages: [{
      message: { ...MESSAGE, body_fetched: true },
      body_plain: '请查收成绩单。',
      body_html: '<p>请查收成绩单。</p>',
      attachments: [],
    } as MessageDetail],
  }
}

function fakeClient() {
  return {
    listAccounts: vi.fn().mockResolvedValue({ accounts: ACCOUNTS, total: ACCOUNTS.length }),
    listFolders: vi.fn().mockImplementation((accountId: string) => Promise.resolve({
      folders: accountId === 'acc-1'
        ? [
            folder('f-1', 'acc-1', 'inbox', '收件箱', 3),
            folder('f-2', 'acc-1', 'sent', '已发送', 0),
            folder('f-3', 'acc-1', 'all', '所有邮件', 0, false),
          ]
        : [folder('f-9', 'acc-2', 'inbox', '收件箱', 1)],
      total: 3,
    })),
    listMessages: vi.fn().mockResolvedValue({ messages: [MESSAGE], next_cursor: '', total: 1 } satisfies MessageList),
    getThread: vi.fn().mockResolvedValue(threadDetail()),
    attachmentDownloadUrl: vi.fn().mockImplementation((id: string) => `/api/v1/attachments/${id}/download`),
    syncAccount: vi.fn().mockResolvedValue({
      account_id: 'acc-1', status: 'ok', message: 'ok', synced: true, started_at: NOW,
    }),
  }
}

type FakeClient = ReturnType<typeof fakeClient>

function mockViewport(isDesktop: boolean) {
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query: string) =>
      ({
        matches: query === DESKTOP_MEDIA_QUERY ? isDesktop : false,
        media: query,
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
      }) as MediaQueryList,
  )
}

/** 与 App.tsx 一致：locale 变化时整棵子树重挂（AppShell 以 locale 作 key）。 */
function LocaleKeyed({ children }: { children: ReactNode }) {
  const locale = useLocale()
  return <Fragment key={locale}>{children}</Fragment>
}

function renderInbox(client: FakeClient = fakeClient()) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  render(
    <QueryClientProvider client={queryClient}>
      <LocaleKeyed>
        <InboxPage client={client as unknown as UnifoldClient} />
      </LocaleKeyed>
    </QueryClientProvider>,
  )
  return client
}

beforeEach(() => {
  window.history.replaceState(null, '', '/')
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  window.history.replaceState(null, '', '/')
})

describe('MobileMailNav 手机端页面栈与顶部文件夹标签（M6-G03）', () => {
  it('点某邮箱直接进该邮箱收件箱，顶部显示 FolderTabs，切到已发送后 popstate 直接回邮箱列表', async () => {
    mockViewport(false)
    const client = renderInbox()

    expect(await screen.findByTestId('mobile-mail-nav')).toBeTruthy()
    expect(screen.getByRole('heading', { level: 1, name: '邮箱' })).toBeTruthy()
    expect(await screen.findByText('me@gmail.com')).toBeTruthy()
    expect(client.listMessages).not.toHaveBeenCalled()

    // 点某邮箱 → 直接进该邮箱收件箱（无中间文件夹页）
    fireEvent.click(screen.getByText('me@gmail.com'))
    expect(await screen.findByRole('button', { name: '返回' })).toBeTruthy()
    expect(screen.getByRole('heading', { level: 1, name: 'me@gmail.com' })).toBeTruthy()
    await waitFor(() =>
      expect(client.listMessages).toHaveBeenCalledWith(
        expect.objectContaining({
          accountId: 'acc-1',
          folderRole: 'inbox',
          folderId: 'f-1',
        }),
      ),
    )
    expect(window.location.search).toContain('m=folder')
    expect(window.location.search).toContain('id=f-1')

    // 顶部显示 FolderTabs，切到「已发送」用 replaceState
    const sentTab = await screen.findByRole('tab', { name: /已发送/ })
    fireEvent.mouseDown(sentTab)
    fireEvent.click(sentTab)
    await waitFor(() =>
      expect(client.listMessages).toHaveBeenCalledWith(
        expect.objectContaining({
          accountId: 'acc-1',
          folderRole: 'sent',
          folderId: 'f-2',
        }),
      ),
    )
    expect(window.location.search).toContain('m=folder')
    expect(window.location.search).toContain('id=f-2')

    // 模拟 history.back() 回到 / → 直接回到邮箱列表
    window.history.replaceState(null, '', '/')
    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate'))
    })
    expect(await screen.findByRole('heading', { level: 1, name: '邮箱' })).toBeTruthy()
  })

  it('点返回按钮逐级回到上一页（邮件详情 → 邮件列表 → 邮箱列表页）', async () => {
    mockViewport(false)
    renderInbox()

    fireEvent.click(await screen.findByText('me@gmail.com'))

    // 在邮件列表页点开邮件进入详情
    fireEvent.click(await screen.findByText('成绩单通知'))
    expect(await screen.findByTestId('email-sandbox')).toBeTruthy()

    // 第 1 次点返回：从邮件详情回到邮件列表页
    fireEvent.click(screen.getByRole('button', { name: '返回' }))
    await waitFor(() => expect(screen.queryByTestId('email-sandbox')).toBeNull())
    expect(await screen.findByText('成绩单通知')).toBeTruthy()

    // 第 2 次点返回：直接从邮件列表页回到邮箱列表页
    fireEvent.click(screen.getByRole('button', { name: '返回' }))
    expect(await screen.findByRole('heading', { level: 1, name: '邮箱' })).toBeTruthy()
    expect(window.location.search).not.toContain('m=')
  })

  it('旧链接 ?m=account&id=acc-1 打开时直接落到该邮箱收件箱并 replaceState 为 folder 链接', async () => {
    mockViewport(false)
    window.history.replaceState(null, '', '/?m=account&id=acc-1')
    const client = renderInbox()

    expect(await screen.findByRole('heading', { level: 1, name: 'me@gmail.com' })).toBeTruthy()
    await waitFor(() =>
      expect(client.listMessages).toHaveBeenCalledWith(
        expect.objectContaining({
          accountId: 'acc-1',
          folderRole: 'inbox',
          folderId: 'f-1',
        }),
      ),
    )
    await waitFor(() => expect(window.location.search).toContain('m=folder'))
    expect(window.location.search).toContain('id=f-1')
  })

  it('桌面宽度下仍渲染原侧栏（Sidebar 存在、MobileMailNav 不存在）', async () => {
    mockViewport(true)
    const client = fakeClient()
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={qc}>
        <MailNavPanel client={client as unknown as UnifoldClient} highlight />
        <InboxPage client={client as unknown as UnifoldClient} />
      </QueryClientProvider>,
    )

    expect(await screen.findByRole('navigation', { name: '邮箱导航' })).toBeTruthy()
    expect(screen.queryByTestId('mobile-mail-nav')).toBeNull()
    expect(await screen.findByText('me@gmail.com')).toBeTruthy()
  })

  it('点邮件推入 t 参数，history.back + popstate 回到同一文件夹邮件列表（M6-F19b）', async () => {
    mockViewport(false)
    renderInbox()

    fireEvent.click(await screen.findByText('me@gmail.com'))

    fireEvent.click(await screen.findByText('成绩单通知'))
    expect(await screen.findByTestId('email-sandbox')).toBeTruthy()
    expect(window.location.search).toContain('m=folder')
    expect(window.location.search).toContain('id=f-1')
    expect(window.location.search).toContain('t=thr-1')

    // 模拟浏览器后退：URL 回到 ?m=folder&id=f-1 并触发 popstate
    window.history.replaceState({ m: 'folder', id: 'f-1' }, '', '/?m=folder&id=f-1')
    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate'))
    })
    expect(await screen.findByText('成绩单通知')).toBeTruthy()
    expect(screen.queryByTestId('email-sandbox')).toBeNull()
    expect(screen.getByRole('heading', { level: 1, name: 'me@gmail.com' })).toBeTruthy()
    expect(window.location.search).not.toContain('t=')
  })

  it('直接以 ?m=folder&id=<id>&t=<thread> 挂载显示读信页，点返回回到邮件列表且 URL 无 t（M6-F19b）', async () => {
    mockViewport(false)
    window.history.replaceState(null, '', '/?m=folder&id=f-1&t=thr-1')
    renderInbox()

    expect(await screen.findByTestId('email-sandbox')).toBeTruthy()
    expect(window.location.search).toContain('t=thr-1')

    fireEvent.click(screen.getByRole('button', { name: '返回' }))
    expect(await screen.findByText('成绩单通知')).toBeTruthy()
    expect(screen.queryByTestId('email-sandbox')).toBeNull()
    expect(window.location.search).toContain('m=folder')
    expect(window.location.search).toContain('id=f-1')
    expect(window.location.search).not.toContain('t=')
  })

  it('手机端聚合视图显示「验证码」入口与「智能分类」三项', async () => {
    mockViewport(false)
    renderInbox()

    expect(await screen.findByTestId('mobile-mail-nav')).toBeTruthy()
    expect(screen.getByRole('button', { name: '验证码' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '重要' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '订阅推广' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '账单订单' })).toBeTruthy()
  })

  it('手机端文件夹标题走词典，不显示 INBOX，切到 en-US 显示 Inbox（M6-M02）', async () => {
    mockViewport(false)
    const client = fakeClient()
    client.listAccounts = vi.fn().mockResolvedValue({ accounts: [ACCOUNTS[0]], total: 1 })
    client.listFolders = vi.fn().mockResolvedValue({
      folders: [
        { ...folder('f-1', 'acc-1', 'inbox', 'INBOX', 3), display_name: '' },
      ],
      total: 1,
    })

    renderInbox(client)
    fireEvent.click(await screen.findByText('me@gmail.com'))
    fireEvent.click(await screen.findByText('成绩单通知'))
    expect(await screen.findByTestId('email-sandbox')).toBeTruthy()
    expect(screen.getByRole('heading', { level: 1, name: '收件箱' })).toBeTruthy()
    expect(screen.queryByText('INBOX')).toBeNull()

    act(() => { setLocalePreference('en-US') })
    expect(await screen.findByRole('heading', { level: 1, name: 'Inbox' })).toBeTruthy()
    act(() => { setLocalePreference('zh-CN') })
  })
})
