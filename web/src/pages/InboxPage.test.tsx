// @vitest-environment jsdom
import '../testing/resizeObserverStub'
import type {
  Account, Folder, MessageDetail, MessageList, MessageSummary, ThreadDetail, UnifoldClient,
} from '@unifold/shared'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MailNavPanel } from '../components/MailNavPanel'
import { InboxPage } from './InboxPage'
import { DEFAULT_MAIL_SELECTION, readMailSelectionFromUrl, setMailSelection } from '../hooks/useMailSelection'
import { relativeTime } from '../components/MessageList'

const NOW = Math.floor(Date.now() / 1000)

function account(id: string, email: string, color: string): Account {
  return {
    id, user_id: 'u1', email_address: email, display_name: email, color, provider_code: 'custom',
    auth_type: 'password', imap_host: 'imap.example.test', imap_port: 993, imap_security: 'tls',
    imap_username: email, send_imap_id: false, receive_only: false, smtp_host: '', smtp_port: 465,
    smtp_security: 'tls', smtp_username: '', key_version: 1, sync_days: 30, sync_enabled: true,
    status: 'active', last_error: '', last_synced_at: NOW, created_at: NOW, updated_at: NOW,
  }
}

function folder(id: string, accountId: string, role: Folder['role'], name: string, unread: number): Folder {
  return {
    id, user_id: 'u1', account_id: accountId, remote_name: name, display_name: name, role,
    sync_enabled: true, uid_validity: 1, uid_next: 10, highest_modseq: 10,
    unread_count: unread, total_count: 10, created_at: NOW, updated_at: NOW,
  }
}

const ACCOUNTS = [account('acc-1', 'me@gmail.com', '#EA4335'), account('acc-2', 'me@school.edu.cn', '#3B82F6')]

/** 一封同时出现在两个邮箱的转发邮件：去重后只返回一条代表记录。 */
const DEDUPED: MessageSummary = {
  id: 'msg-1', user_id: 'u1', account_id: 'acc-1', folder_id: 'f-1', remote_uid: 7, modseq: 3,
  message_id: '<invoice-1@school.edu.cn>', x_gm_msgid: '', x_gm_thrid: '', thread_id: 'thr-1',
  in_reply_to: '', references_header: '', subject: '增值税电子普通发票通知', from_name: '教务处',
  from_address: 'office@school.edu.cn', to_json: '[]', cc_json: '[]', bcc_json: '[]', reply_to_json: '[]',
  snippet: '您本学期的学费发票已开具，请查收附件。', body_fetched: false, is_read: false,
  is_starred: false, is_answered: false, is_draft: false, has_attachments: true,
  attachment_names: '发票.pdf', size_bytes: 2048, sent_at: NOW - 120, received_at: NOW - 120,
  created_at: NOW, updated_at: NOW,
  locations: [
    { account_id: 'acc-1', folder_id: 'f-1', folder_role: 'inbox' },
    { account_id: 'acc-2', folder_id: 'f-9', folder_role: 'inbox' },
  ],
  thread_count: 3,
}

/** 选中会话后右侧 ThreadReader 拉取的对话串（单封，正文为 HTML）。 */
function threadDetail(): ThreadDetail {
  return {
    thread_id: 'thr-1',
    messages: [{
      message: { ...DEDUPED, body_fetched: true },
      body_plain: '您本学期的学费发票已开具，请查收附件。',
      body_html: '<p>您本学期的学费发票已开具，请查收附件。</p>',
      attachments: [],
    } as MessageDetail],
  }
}

function page(messages: MessageSummary[], nextCursor = ''): MessageList {
  return { messages, next_cursor: nextCursor, total: messages.length }
}

function fakeClient() {
  return {
    listAccounts: vi.fn().mockResolvedValue({ accounts: ACCOUNTS, total: ACCOUNTS.length }),
    listFolders: vi.fn().mockImplementation((accountId: string) => Promise.resolve({
      folders: accountId === 'acc-1'
        ? [folder('f-1', 'acc-1', 'inbox', '收件箱', 2), folder('f-2', 'acc-1', 'sent', '已发送', 0)]
        : [folder('f-9', 'acc-2', 'inbox', '收件箱', 5)],
      total: 2,
    })),
    listMessages: vi.fn().mockResolvedValue(page([DEDUPED])),
    getThread: vi.fn().mockResolvedValue(threadDetail()),
    attachmentDownloadUrl: vi.fn().mockImplementation((id: string) => `/api/v1/attachments/${id}/download`),
    syncAccount: vi.fn().mockResolvedValue({
      account_id: 'acc-1', status: 'ok', message: '同步完成', synced: true, started_at: NOW,
    }),
  }
}

type FakeClient = ReturnType<typeof fakeClient>

function renderPage(client: FakeClient) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  render(
    <QueryClientProvider client={queryClient}>
      <MailNavPanel client={client as unknown as UnifoldClient} highlight />
      <InboxPage client={client as unknown as UnifoldClient} />
    </QueryClientProvider>,
  )
}

function lastParams(client: FakeClient): Record<string, unknown> {
  const calls = client.listMessages.mock.calls
  return (calls[calls.length - 1] as unknown[])[0] as Record<string, unknown>
}

afterEach(cleanup)

describe('InboxPage 左侧导航与去重会话列表', () => {
  it('默认展示所有收件箱，并列出聚合视图与每个邮箱的文件夹', async () => {
    const client = fakeClient()
    renderPage(client)

    expect(await screen.findByText('所有收件箱')).toBeTruthy()
    expect(screen.getByText('星标邮件')).toBeTruthy()
    expect(screen.getByText('废纸篓')).toBeTruthy()
    expect(await screen.findByText('me@gmail.com')).toBeTruthy()
    expect(await screen.findByText('me@school.edu.cn')).toBeTruthy()
    expect(screen.queryByRole('list', { name: 'me@gmail.com' })).toBeNull()

    await waitFor(() => expect(client.listFolders).toHaveBeenCalledWith('acc-1'))
    expect(client.listFolders).toHaveBeenCalledWith('acc-2')
    expect(lastParams(client)).toMatchObject({ accountId: 'all', folderRole: 'inbox' })
  })

  it('去重邮件只显示一条，并带颜色胶囊、会话封数与附件图标', async () => {
    renderPage(fakeClient())

    expect(await screen.findByText('增值税电子普通发票通知')).toBeTruthy()
    expect(screen.getAllByText('增值税电子普通发票通知')).toHaveLength(1)
    expect(screen.getByText('您本学期的学费发票已开具，请查收附件。')).toBeTruthy()
    expect(screen.getByText('[3]')).toBeTruthy()
    expect(screen.getByLabelText('含附件')).toBeTruthy()

    const pills = screen.getAllByTestId('location-pill')
    expect(pills).toHaveLength(2)
    expect(pills[0]?.textContent).toContain('me@gmail.com · 收件箱')
    expect(pills[1]?.textContent).toContain('me@school.edu.cn · 收件箱')
    expect(within(pills[0] as HTMLElement).getByText('me@gmail.com · 收件箱')).toBeTruthy()
  })

  it('点击某个邮箱的文件夹后按该邮箱与文件夹重新查询', async () => {
    const client = fakeClient()
    renderPage(client)

    const gmailBtn = await screen.findByRole('button', { name: 'me@gmail.com' })
    fireEvent.click(gmailBtn)

    const sentTab = await screen.findByRole('tab', { name: '已发送' })
    fireEvent.mouseDown(sentTab, { button: 0 })

    await waitFor(() => expect(lastParams(client)).toMatchObject({
      accountId: 'acc-1', folderRole: 'sent', folderId: 'f-2',
    }))
    expect(sentTab.getAttribute('aria-current')).toBe('page')
  })

  it('单邮箱视图分类筛选写入 URL，刷新后仍按该分类查询当前文件夹', async () => {
    window.history.replaceState({}, '', '/')
    setMailSelection(DEFAULT_MAIL_SELECTION)
    const client = fakeClient()
    renderPage(client)

    fireEvent.click(await screen.findByRole('button', { name: 'me@gmail.com' }))
    const inboxTab = await screen.findByRole('tab', { name: /^收件箱/ })
    fireEvent.mouseDown(inboxTab, { button: 0 })
    await waitFor(() => expect(lastParams(client).folderId).toBe('f-1'))
    const filter = await screen.findByTestId('category-filter')
    fireEvent.click(within(filter).getByRole('button', { name: '验证码' }))

    await waitFor(() => expect(lastParams(client)).toMatchObject({
      accountId: 'acc-1', folderRole: 'inbox', folderId: 'f-1', category: 'otp',
    }))
    expect(window.location.search).toContain('cat=otp')
    expect(within(filter).getByRole('button', { name: '验证码' }).getAttribute('aria-pressed')).toBe('true')

    cleanup()
    setMailSelection(readMailSelectionFromUrl(window.location.search))
    const refreshed = fakeClient()
    renderPage(refreshed)
    await waitFor(() => expect(lastParams(refreshed)).toMatchObject({
      accountId: 'acc-1', folderRole: 'inbox', folderId: 'f-1', category: 'otp',
    }))
    const refreshedFilter = await screen.findByTestId('category-filter')
    expect(within(refreshedFilter).getByRole('button', { name: '验证码' }).getAttribute('aria-pressed')).toBe('true')

    fireEvent.click(within(refreshedFilter).getByRole('button', { name: '全部' }))
    await waitFor(() => expect(lastParams(refreshed).category).toBeUndefined())
    expect(window.location.search).not.toContain('cat=')
  })

  it('点击聚合视图「星标邮件」切回跨邮箱视图', async () => {
    const client = fakeClient()
    renderPage(client)

    fireEvent.click(await screen.findByRole('button', { name: '星标邮件' }))

    await waitFor(() => expect(lastParams(client)).toMatchObject({
      accountId: 'all', folderRole: 'starred',
    }))
  })

  it('手动刷新按钮调用 syncAccount 并提示同步结果', async () => {
    const client = fakeClient()
    renderPage(client)

    fireEvent.click(await screen.findByRole('button', { name: '刷新 me@gmail.com' }))

    await waitFor(() => expect(client.syncAccount).toHaveBeenCalledWith('acc-1'))
    expect(await screen.findByText('同步完成')).toBeTruthy()
  })

  it('输入 2 字词「发票」搜索无结果时，点击按钮触发 remote=true 远端穿透', async () => {
    const client = fakeClient()
    client.listMessages.mockImplementation(async (params: { q?: string; remote?: boolean }) => ({
      messages: [],
      total: 0,
      next_cursor: '',
      engine: params?.q ? 'fts5' : undefined,
    }))
    renderPage(client)

    const input = await screen.findByLabelText('搜索邮件')
    fireEvent.change(input, { target: { value: '发票' } })
    fireEvent.click(screen.getByRole('button', { name: '搜索' }))

    await waitFor(() => expect(lastParams(client)).toMatchObject({ q: '发票' }))
    expect(lastParams(client).remote).toBeUndefined()

    fireEvent.click(screen.getByRole('button', { name: '未找到？点击穿透搜索远端服务器历史邮件' }))

    await waitFor(() => expect(lastParams(client)).toMatchObject({ q: '发票', remote: true }))
    expect(screen.getByRole('button', { name: '已穿透远端搜索' })).toBeTruthy()
  })

  it('勾选「只看未读」后请求带上 unreadOnly', async () => {
    const client = fakeClient()
    renderPage(client)

    fireEvent.click(await screen.findByLabelText('只看未读'))

    await waitFor(() => expect(lastParams(client)).toMatchObject({ unreadOnly: true }))
  })

  it('点击会话后在右侧阅读面板加载该对话串', async () => {
    const client = fakeClient()
    renderPage(client)

    fireEvent.click(await screen.findByText('增值税电子普通发票通知'))

    await waitFor(() => expect(client.getThread).toHaveBeenCalledWith('thr-1'))
    const detail = screen.getByLabelText('邮件详情')
    expect(await within(detail).findByText('1 封')).toBeTruthy()
    expect(await within(detail).findByTestId('email-sandbox')).toBeTruthy()
  })

  it('存在 next_cursor 时「加载更多」用游标请求下一页', async () => {
    const client = fakeClient()
    client.listMessages
      .mockResolvedValueOnce(page([DEDUPED], 'cursor-2'))
      .mockResolvedValueOnce(page([{ ...DEDUPED, id: 'msg-2', thread_id: 'thr-2', subject: '第二封' }]))
    renderPage(client)

    fireEvent.click(await screen.findByRole('button', { name: '加载更多' }))

    await waitFor(() => expect(lastParams(client)).toMatchObject({ cursor: 'cursor-2' }))
    expect(await screen.findByText('第二封')).toBeTruthy()
    expect(screen.queryByRole('button', { name: '加载更多' })).toBeNull()
  })

  it('毫秒时间戳（UnixMilli）按真实间隔显示相对时间，不再永远「刚刚」', async () => {
    const client = fakeClient()
    const nowMs = Date.now()
    client.listMessages.mockResolvedValue(page([{
      ...DEDUPED, received_at: nowMs - 5 * 60_000, sent_at: nowMs - 5 * 60_000,
    }]))
    renderPage(client)

    expect(await screen.findByText('5 分钟前')).toBeTruthy()
    expect(screen.queryByText('刚刚')).toBeNull()
  })

  it('relativeTime 同时兼容秒级与毫秒级时间戳', () => {
    const nowMs = 1_760_000_000_000
    expect(relativeTime(nowMs - 5 * 60_000, nowMs)).toBe('5 分钟前')
    expect(relativeTime(Math.floor(nowMs / 1000) - 5 * 60, nowMs)).toBe('5 分钟前')
    expect(relativeTime(nowMs - 3 * 3_600_000, nowMs)).toBe('3 小时前')
    expect(relativeTime(nowMs - 2 * 86_400_000, nowMs)).toBe('2 天前')
    expect(relativeTime(0, nowMs)).toBe('')
  })
})
