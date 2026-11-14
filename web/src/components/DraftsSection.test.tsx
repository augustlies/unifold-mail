// @vitest-environment jsdom
import '../testing/resizeObserverStub'
import type { Account, Draft, UnifoldClient } from '@unifold/shared'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setLocalePreference } from '../appI18n'
import { useCompose } from '../hooks/useCompose'
import { setMailSelection } from '../hooks/useMailSelection'
import { InboxPage } from '../pages/InboxPage'
import { DraftsSection } from './DraftsSection'
import { DESKTOP_MEDIA_QUERY } from './MobileMailNav'

const NOW = Math.floor(Date.now() / 1000)

const ACCOUNTS: Account[] = [
  {
    id: 'acc-1',
    user_id: 'u1',
    email_address: 'work@example.com',
    display_name: 'Work',
    color: '#2563eb',
    provider_code: 'gmail',
    auth_type: 'password',
    imap_host: 'imap.example.com',
    imap_port: 993,
    imap_security: 'tls',
    imap_username: 'work@example.com',
    send_imap_id: false,
    receive_only: false,
    smtp_host: 'smtp.example.com',
    smtp_port: 465,
    smtp_security: 'tls',
    smtp_username: 'work@example.com',
    key_version: 1,
    sync_days: 30,
    sync_enabled: true,
    status: 'active',
    last_error: '',
    last_synced_at: NOW,
    created_at: NOW,
    updated_at: NOW,
  },
]

const DRAFTS: Draft[] = [
  {
    id: 'draft-1',
    user_id: 'u1',
    account_id: 'acc-1',
    in_reply_to_message_id: 'msg-99',
    to: ['alice@example.com', 'bob@example.com'],
    cc: ['carol@example.com'],
    bcc: [],
    subject: '季度报告草稿',
    body_text: '草稿纯文本',
    body_html: '<p>草稿 HTML</p>',
    created_at: (NOW - 600) * 1000,
    updated_at: (NOW - 300) * 1000,
  },
  {
    id: 'draft-2',
    user_id: 'u1',
    account_id: 'acc-1',
    in_reply_to_message_id: '',
    to: [],
    cc: [],
    bcc: [],
    subject: '',
    body_text: '未填主题和收件人',
    body_html: '<p>未填主题和收件人</p>',
    created_at: (NOW - 60) * 1000,
    updated_at: (NOW - 30) * 1000,
  },
]

function mockViewport(desktop: boolean) {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: vi.fn((query: string) => ({
      matches: query === DESKTOP_MEDIA_QUERY ? desktop : false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    })),
  })
}

function makeClient(drafts: Draft[] = DRAFTS) {
  return {
    listDrafts: vi.fn().mockResolvedValue({ drafts, total: drafts.length }),
    deleteDraft: vi.fn().mockResolvedValue({ deleted: true as const, id: 'draft-1' }),
    listAccounts: vi.fn().mockResolvedValue({ accounts: ACCOUNTS, total: ACCOUNTS.length }),
    listFolders: vi.fn().mockResolvedValue({ folders: [], total: 0 }),
    listMessages: vi.fn().mockResolvedValue({ messages: [], next_cursor: '', total: 0 }),
    suggestContacts: vi.fn().mockResolvedValue([]),
  }
}

describe('DraftsSection 草稿箱未发出草稿列表 (M6-H09e)', () => {
  beforeEach(() => {
    setLocalePreference('zh-CN')
    mockViewport(true)
    useCompose.getState().close()
    setMailSelection({ accountId: 'all', folderRole: 'inbox', folderId: '' })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    cleanup()
    useCompose.getState().close()
  })

  it('没有草稿时不渲染任何内容', async () => {
    const client = makeClient([])
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const { container } = render(
      <QueryClientProvider client={qc}>
        <DraftsSection client={client as unknown as UnifoldClient} accounts={ACCOUNTS} />
      </QueryClientProvider>,
    )

    await waitFor(() => expect(client.listDrafts).toHaveBeenCalledTimes(1))
    expect(screen.queryByTestId('drafts-section')).toBeNull()
    expect(container.textContent).toBe('')
  })

  it('列出草稿：展示收件人/（无收件人）、主题/（无主题）、更新时间与发件邮箱圆点', async () => {
    const client = makeClient()
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={qc}>
        <DraftsSection client={client as unknown as UnifoldClient} accounts={ACCOUNTS} />
      </QueryClientProvider>,
    )

    expect(await screen.findByText('alice@example.com, bob@example.com')).toBeTruthy()
    expect(screen.getByText('季度报告草稿')).toBeTruthy()
    expect(screen.getByText('5 分钟前')).toBeTruthy()

    expect(screen.getByText('（无收件人）')).toBeTruthy()
    expect(screen.getByText('（无主题）')).toBeTruthy()

    const dot = screen.getByTestId('draft-account-dot-draft-1')
    expect(dot.style.backgroundColor).toBe('rgb(37, 99, 235)')
  })

  it('点击草稿行调用 openDraft 并把草稿字段转成 initial（含 draft_id、in_reply_to_message_id、发件邮箱）', async () => {
    const client = makeClient()
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={qc}>
        <DraftsSection client={client as unknown as UnifoldClient} accounts={ACCOUNTS} />
      </QueryClientProvider>,
    )

    fireEvent.click(await screen.findByText('季度报告草稿'))

    const state = useCompose.getState()
    expect(state.open).toBe(true)
    expect(state.draft?.id).toBe('draft-1')
    expect(state.initial).toMatchObject({
      draft_id: 'draft-1',
      in_reply_to_message_id: 'msg-99',
      inReplyToMessageId: 'msg-99',
      fromAccountId: 'acc-1',
      account_id: 'acc-1',
      to: ['alice@example.com', 'bob@example.com'],
      cc: ['carol@example.com'],
      bcc: [],
      subject: '季度报告草稿',
      bodyHtml: '<p>草稿 HTML</p>',
      bodyText: '草稿纯文本',
    })
  })

  it('行尾删除按钮确认后调用 deleteDraft 并刷新草稿列表，且不触发 openDraft', async () => {
    const client = makeClient()
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={qc}>
        <DraftsSection client={client as unknown as UnifoldClient} accounts={ACCOUNTS} />
      </QueryClientProvider>,
    )

    await screen.findByText('季度报告草稿')
    fireEvent.click(screen.getByTestId('delete-draft-draft-1'))

    expect(useCompose.getState().open).toBe(false)
    expect(client.deleteDraft).not.toHaveBeenCalled()

    const dialog = await screen.findByRole('alertdialog')
    fireEvent.click(within(dialog).getByRole('button', { name: '取消' }))
    expect(client.deleteDraft).not.toHaveBeenCalled()

    fireEvent.click(screen.getByTestId('delete-draft-draft-1'))
    const dialog2 = await screen.findByRole('alertdialog')
    fireEvent.click(within(dialog2).getByRole('button', { name: '确认永久删除' }))

    await waitFor(() => expect(client.deleteDraft).toHaveBeenCalledWith('draft-1'))
  })

  it('桌面与手机端在聚合视图 folderRole === drafts 时渲染 DraftsSection 并可点开写信窗', async () => {
    setMailSelection({ accountId: 'all', folderRole: 'drafts', folderId: '' })
    const client = makeClient()
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })

    const { unmount } = render(
      <QueryClientProvider client={qc}>
        <InboxPage client={client as unknown as UnifoldClient} />
      </QueryClientProvider>,
    )

    expect(await screen.findByText('季度报告草稿')).toBeTruthy()
    fireEvent.click(screen.getByText('季度报告草稿'))
    expect((await screen.findByLabelText('主题') as HTMLInputElement).value).toBe('季度报告草稿')
    unmount()

    useCompose.getState().close()
    mockViewport(false)
    window.history.replaceState({}, '', '/?m=folder&id=drafts&box=all&role=drafts')
    setMailSelection({ accountId: 'all', folderRole: 'drafts', folderId: '' })

    render(
      <QueryClientProvider client={qc}>
        <InboxPage client={client as unknown as UnifoldClient} />
      </QueryClientProvider>,
    )

    expect(await screen.findByText('季度报告草稿')).toBeTruthy()
  })
})
