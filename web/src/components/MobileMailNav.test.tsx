// @vitest-environment jsdom
import '../testing/resizeObserverStub'
import type {
  Account, Folder, MessageDetail, MessageList, MessageSummary, ThreadDetail, UnifoldClient,
} from '@unifold/shared'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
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

function renderInbox(client: FakeClient = fakeClient()) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  render(
    <QueryClientProvider client={queryClient}>
      <InboxPage client={client as unknown as UnifoldClient} />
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

describe('MobileMailNav 手机端三级页面栈与返回导航（M6-F10）', () => {
  it('手机宽度下初始显示邮箱列表，点某邮箱进文件夹页，点文件夹进邮件列表并带正确参数调用 listMessages', async () => {
    mockViewport(false)
    const client = renderInbox()

    expect(await screen.findByTestId('mobile-mail-nav')).toBeTruthy()
    expect(screen.getByRole('heading', { level: 1, name: '邮箱' })).toBeTruthy()
    expect(await screen.findByText('me@gmail.com')).toBeTruthy()
    expect(screen.getByText('me@school.edu.cn')).toBeTruthy()
    expect(client.listMessages).not.toHaveBeenCalled()

    // 点某邮箱 → 进入该邮箱文件夹页并出现返回按钮与 F04 同步标注
    fireEvent.click(screen.getByText('me@gmail.com'))
    expect(await screen.findByRole('button', { name: '返回' })).toBeTruthy()
    expect(screen.getByRole('heading', { level: 1, name: 'me@gmail.com' })).toBeTruthy()
    expect(window.location.search).toContain('m=account')
    expect(window.location.search).toContain('id=acc-1')

    const folderList = await screen.findByRole('list', { name: 'me@gmail.com' })
    expect(within(folderList).queryByText('不单独同步')).toBeNull()
    const sentBtn = within(folderList).getByRole('button', { name: /已发送/ })

    // 点文件夹 → 邮件列表页并按该邮箱和文件夹调用 listMessages
    fireEvent.click(sentBtn)
    await waitFor(() =>
      expect(client.listMessages).toHaveBeenCalledWith(
        expect.objectContaining({
          accountId: 'acc-1',
          folderRole: 'sent',
          folderId: 'f-2',
        }),
      ),
    )
    expect(screen.getByRole('heading', { level: 1, name: '已发送' })).toBeTruthy()
    expect(window.location.search).toContain('m=folder')
    expect(window.location.search).toContain('id=f-2')
  })

  it('点返回按钮逐级回到上一页（邮件详情 → 邮件列表 → 文件夹页 → 邮箱列表页）', async () => {
    mockViewport(false)
    renderInbox()

    fireEvent.click(await screen.findByText('me@gmail.com'))
    const folderList = await screen.findByRole('list', { name: 'me@gmail.com' })
    fireEvent.click(within(folderList).getByRole('button', { name: /^收件箱/ }))

    // 在邮件列表页点开邮件进入详情
    fireEvent.click(await screen.findByText('成绩单通知'))
    expect(await screen.findByTestId('email-sandbox')).toBeTruthy()

    // 第 1 次点返回：从邮件详情回到邮件列表页
    fireEvent.click(screen.getByRole('button', { name: '返回' }))
    await waitFor(() => expect(screen.queryByTestId('email-sandbox')).toBeNull())
    expect(await screen.findByText('成绩单通知')).toBeTruthy()

    // 第 2 次点返回：从邮件列表页回到该邮箱文件夹页
    fireEvent.click(screen.getByRole('button', { name: '返回' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'me@gmail.com' })).toBeTruthy()
    expect(window.location.search).toContain('m=account')

    // 第 3 次点返回：从文件夹页回到邮箱列表页
    fireEvent.click(screen.getByRole('button', { name: '返回' }))
    expect(await screen.findByRole('heading', { level: 1, name: '邮箱' })).toBeTruthy()
    expect(window.location.search).not.toContain('m=')
  })

  it('触发浏览器 popstate 同样逐级返回上一页', async () => {
    mockViewport(false)
    renderInbox()

    fireEvent.click(await screen.findByText('me@gmail.com'))
    const folderList = await screen.findByRole('list', { name: 'me@gmail.com' })
    fireEvent.click(within(folderList).getByRole('button', { name: /已发送/ }))
    expect(await screen.findByRole('heading', { level: 1, name: '已发送' })).toBeTruthy()

    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate'))
    })
    expect(await screen.findByRole('heading', { level: 1, name: 'me@gmail.com' })).toBeTruthy()

    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate'))
    })
    expect(await screen.findByRole('heading', { level: 1, name: '邮箱' })).toBeTruthy()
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
    const folderList = await screen.findByRole('list', { name: 'me@gmail.com' })
    fireEvent.click(within(folderList).getByRole('button', { name: /^收件箱/ }))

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
    expect(screen.getByRole('heading', { level: 1, name: '收件箱' })).toBeTruthy()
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
})
