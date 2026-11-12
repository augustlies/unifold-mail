// @vitest-environment jsdom
import '../testing/resizeObserverStub'
import type { Account, Folder, MessageList as MessageListPayload, MessageSummary, UnifoldClient } from '@unifold/shared'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { setLocalePreference } from '../appI18n'
import { MessageList, relativeTime } from './MessageList'
import { SearchBar } from './SearchBar'
import { Sidebar, type MailSelection } from './Sidebar'

const NOW = 1_760_000_000

function account(id: string, email: string, status: Account['status'] = 'active'): Account {
  return {
    id, user_id: 'u1', email_address: email, display_name: email, color: '#EA4335', provider_code: 'custom',
    auth_type: 'password', imap_host: 'imap.example.test', imap_port: 993, imap_security: 'tls',
    imap_username: email, send_imap_id: false, receive_only: false, smtp_host: '', smtp_port: 465,
    smtp_security: 'tls', smtp_username: '', key_version: 1, sync_days: 30, sync_enabled: true,
    status, last_error: '', last_synced_at: NOW, created_at: NOW, updated_at: NOW,
  }
}

function folder(id: string, accountId: string, role: Folder['role'], name: string, syncEnabled = true): Folder {
  return {
    id, user_id: 'u1', account_id: accountId, remote_name: name, display_name: name, role,
    sync_enabled: syncEnabled, uid_validity: 1, uid_next: 10, highest_modseq: 10,
    unread_count: 2, total_count: 10, created_at: NOW, updated_at: NOW,
  }
}

const ACCOUNTS = [account('acc-1', 'me@gmail.com')]

const MESSAGE: MessageSummary = {
  id: 'msg-1', user_id: 'u1', account_id: 'acc-1', folder_id: 'f-1', remote_uid: 7, modseq: 3,
  message_id: '<invoice-1@school.edu.cn>', x_gm_msgid: '', x_gm_thrid: '', thread_id: 'thr-1',
  in_reply_to: '', references_header: '', subject: '', from_name: '', from_address: '',
  to_json: '[]', cc_json: '[]', bcc_json: '[]', reply_to_json: '[]',
  snippet: 'snippet', body_fetched: false, is_read: false, is_starred: false, is_answered: false,
  is_draft: false, has_attachments: true, attachment_names: 'a.pdf', size_bytes: 2048,
  sent_at: NOW, received_at: NOW, created_at: NOW, updated_at: NOW,
  locations: [{ account_id: 'acc-1', folder_id: 'f-1', folder_role: 'inbox' }],
  thread_count: 1,
}

const SELECTION: MailSelection = { accountId: 'all', folderRole: 'inbox', folderId: '' }

function fakeClient(messages: MessageSummary[] = [MESSAGE]) {
  const payload: MessageListPayload = { messages, next_cursor: '', total: messages.length, engine: 'fts5' }
  return {
    listFolders: vi.fn().mockResolvedValue({
      folders: [folder('f-1', 'acc-1', 'inbox', 'INBOX'), folder('f-2', 'acc-1', 'sent', 'Sent', false)],
      total: 2,
    }),
    listMessages: vi.fn().mockResolvedValue(payload),
    syncAccount: vi.fn().mockResolvedValue({
      account_id: 'acc-1', status: 'ok', message: '', synced: true, started_at: NOW,
    }),
  }
}

type FakeClient = ReturnType<typeof fakeClient>

function renderWithQuery(node: React.ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(<QueryClientProvider client={queryClient}>{node}</QueryClientProvider>)
}

function renderSidebar(client: FakeClient) {
  return renderWithQuery(
    <Sidebar client={client as unknown as UnifoldClient} accounts={ACCOUNTS}
      selection={SELECTION} onSelect={() => {}} />,
  )
}

function renderList(client: FakeClient, searchQuery = '') {
  return renderWithQuery(
    <MessageList client={client as unknown as UnifoldClient} accounts={ACCOUNTS} selection={SELECTION}
      searchQuery={searchQuery} remoteSearch={false} unreadOnly={false}
      activeThreadId={null} onSelectThread={() => {}} />,
  )
}

function renderSearchBar(remoteSearch = false) {
  return render(
    <SearchBar query="发票" unreadOnly={false} remoteSearch={remoteSearch}
      onQueryChange={() => {}} onUnreadOnlyChange={() => {}} onRemoteSearch={() => {}} />,
  )
}

afterEach(() => {
  cleanup()
  setLocalePreference('zh-CN')
})

describe('Sidebar / MessageList / SearchBar 双语化', () => {
  it('zh-CN 下三个组件显示中文文案', async () => {
    const client = fakeClient()
    renderSidebar(client)
    expect(await screen.findByText('所有收件箱')).toBeTruthy()
    expect(screen.getByText('聚合视图')).toBeTruthy()
    expect(screen.getByText('我的邮箱')).toBeTruthy()
    expect(screen.getByRole('navigation', { name: '邮箱导航' })).toBeTruthy()
    expect(await screen.findByRole('button', { name: '刷新 me@gmail.com' })).toBeTruthy()
    expect(await screen.findByText('未同步')).toBeTruthy()
    expect(screen.getByRole('img', { name: '同步状态：正常' })).toBeTruthy()

    renderList(client, '发票')
    expect(await screen.findByText('共 1 封')).toBeTruthy()
    expect(screen.getByText('· 搜索「发票」')).toBeTruthy()
    expect(screen.getByText('· 引擎 fts5')).toBeTruthy()
    expect(screen.getByText('（未知发件人）')).toBeTruthy()
    expect(screen.getByText('（无主题）')).toBeTruthy()
    expect(screen.getByLabelText('含附件')).toBeTruthy()
    expect(screen.getByText('me@gmail.com · 收件箱')).toBeTruthy()

    renderSearchBar()
    expect(screen.getByLabelText('搜索邮件')).toBeTruthy()
    expect(screen.getByRole('button', { name: '搜索' })).toBeTruthy()
    expect(screen.getByLabelText('只看未读')).toBeTruthy()
    expect(screen.getByRole('button', { name: '未找到？点击穿透搜索远端服务器历史邮件' })).toBeTruthy()
  })

  it('en-US 下三个组件显示英文文案且不再出现中文', async () => {
    setLocalePreference('en-US')
    const client = fakeClient()

    const sidebar = renderSidebar(client)
    expect(await screen.findByText('All inboxes')).toBeTruthy()
    expect(screen.getByText('Aggregate views')).toBeTruthy()
    expect(screen.getByText('My mailboxes')).toBeTruthy()
    expect(screen.getByRole('navigation', { name: 'Mailbox navigation' })).toBeTruthy()
    expect(await screen.findByRole('button', { name: 'Refresh me@gmail.com' })).toBeTruthy()
    expect(await screen.findByText('Not synced')).toBeTruthy()
    expect(screen.getByRole('img', { name: 'Sync status: Healthy' })).toBeTruthy()
    expect(sidebar.container.textContent).not.toMatch(/[\u4e00-\u9fa5]/)
    sidebar.unmount()

    const list = renderList(client, 'invoice')
    expect(await screen.findByText('1 messages')).toBeTruthy()
    expect(screen.getByText('· Search “invoice”')).toBeTruthy()
    expect(screen.getByText('· Engine fts5')).toBeTruthy()
    expect(screen.getByText('(Unknown sender)')).toBeTruthy()
    expect(screen.getByText('(No subject)')).toBeTruthy()
    expect(screen.getByLabelText('Has attachments')).toBeTruthy()
    expect(screen.getByText('me@gmail.com · Inbox')).toBeTruthy()
    expect(list.container.textContent).not.toMatch(/[\u4e00-\u9fa5]/)
    list.unmount()

    const search = renderSearchBar()
    expect(screen.getByLabelText('Search mail')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Search' })).toBeTruthy()
    expect(screen.getByLabelText('Unread only')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Nothing found? Search the remote server history' })).toBeTruthy()
    expect(search.container.textContent).not.toMatch(/[\u4e00-\u9fa5]/)
  })

  it('en-US 下空状态、加载失败与远端搜索按钮取英文词', async () => {
    setLocalePreference('en-US')
    const client = fakeClient([])
    renderList(client)
    expect(await screen.findByText('No messages here yet')).toBeTruthy()

    const failing = fakeClient()
    failing.listMessages.mockRejectedValue(new Error('boom'))
    renderList(failing)
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'Could not load messages. Try again later.')

    renderSearchBar(true)
    expect(screen.getByRole('button', { name: 'Remote search enabled' })).toBeTruthy()
  })

  it('en-US 下同步结果与失败提示取英文词', async () => {
    setLocalePreference('en-US')
    const client = fakeClient()
    renderSidebar(client)
    fireEvent.click(await screen.findByRole('button', { name: 'Refresh me@gmail.com' }))
    expect(await screen.findByText('Sync complete')).toBeTruthy()

    const failing = fakeClient()
    failing.syncAccount.mockRejectedValue(new Error('boom'))
    renderSidebar(failing)
    const buttons = await screen.findAllByRole('button', { name: 'Refresh me@gmail.com' })
    fireEvent.click(buttons[buttons.length - 1] as HTMLElement)
    await waitFor(() => expect(screen.getByText('Sync failed. Try again later.')).toBeTruthy())
  })

  it('relativeTime 随语言切换取词', () => {
    const nowMs = 1_760_000_000_000
    expect(relativeTime(nowMs - 5 * 60_000, nowMs)).toBe('5 分钟前')
    setLocalePreference('en-US')
    expect(relativeTime(nowMs - 5 * 60_000, nowMs)).toBe('5 min ago')
    expect(relativeTime(nowMs - 3 * 3_600_000, nowMs)).toBe('3 h ago')
    expect(relativeTime(nowMs - 2 * 86_400_000, nowMs)).toBe('2 d ago')
    expect(relativeTime(nowMs - 5_000, nowMs)).toBe('Just now')
  })
})
