// @vitest-environment jsdom
import '../testing/resizeObserverStub'
import type { Account, Folder, MessageSummary, UnifoldClient } from '@unifold/shared'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ActionToolbar } from '../components/ActionToolbar'
import { MailNavPanel } from '../components/MailNavPanel'
import { InboxPage } from './InboxPage'

const NOW = 1_760_000_000

function account(id: string, email: string): Account {
  return {
    id, user_id: 'u1', email_address: email, display_name: email, color: '#EA4335', provider_code: 'custom',
    auth_type: 'password', imap_host: 'imap.example.test', imap_port: 993, imap_security: 'tls',
    imap_username: email, send_imap_id: false, receive_only: false, smtp_host: '', smtp_port: 465,
    smtp_security: 'tls', smtp_username: '', key_version: 1, sync_days: 30, sync_enabled: true,
    status: 'active', last_error: '', last_synced_at: NOW, created_at: NOW, updated_at: NOW,
  }
}

function folder(id: string, accountId: string, unread: number): Folder {
  return {
    id, user_id: 'u1', account_id: accountId, remote_name: 'INBOX', display_name: 'INBOX', role: 'inbox',
    sync_enabled: true, uid_validity: 1, uid_next: 10, highest_modseq: 10,
    unread_count: unread, total_count: 10, created_at: NOW, updated_at: NOW,
  }
}

function message(id: string, isRead: boolean): MessageSummary {
  return {
    id, user_id: 'u1', account_id: 'acc-1', folder_id: 'f-1', remote_uid: 7, modseq: 3,
    message_id: `<${id}@x>`, x_gm_msgid: '', x_gm_thrid: '', thread_id: `thr-${id}`,
    in_reply_to: '', references_header: '', subject: `主题 ${id}`, from_name: `发件人 ${id}`,
    from_address: 'a@x.test', to_json: '[]', cc_json: '[]', bcc_json: '[]', reply_to_json: '[]',
    snippet: '摘要', body_fetched: false, is_read: isRead, is_starred: false, is_answered: false,
    is_draft: false, has_attachments: false, attachment_names: '', size_bytes: 10,
    sent_at: NOW, received_at: NOW, created_at: NOW, updated_at: NOW, locations: [], thread_count: 1,
  }
}

// 同品牌两个邮箱：侧栏必须是两行、两个同样的服务商图标。
const ACCOUNTS = [account('acc-1', 'one@gmail.com'), account('acc-2', 'two@gmail.com')]

function fakeClient() {
  return {
    listAccounts: vi.fn().mockResolvedValue({ accounts: ACCOUNTS, total: ACCOUNTS.length }),
    listFolders: vi.fn().mockImplementation((accountId: string) => Promise.resolve({
      folders: [folder(`f-${accountId}`, accountId, accountId === 'acc-1' ? 7 : 0)], total: 1,
    })),
    listMessages: vi.fn().mockResolvedValue({
      messages: [message('m-1', false), message('m-2', true)], next_cursor: '', total: 2,
    }),
    getThread: vi.fn().mockReturnValue(new Promise(() => {})),
    syncAccount: vi.fn(),
  }
}

function wrapper({ children }: { children: ReactNode }) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
}

function renderPage(client = fakeClient()) {
  const c = client as unknown as UnifoldClient
  return render(
    <>
      <MailNavPanel client={c} highlight />
      <InboxPage client={c} />
    </>,
    { wrapper },
  )
}

afterEach(() => {
  cleanup()
  document.body.innerHTML = ''
})

describe('收件箱外观（M6-U02）', () => {
  it('「我的邮箱」每个邮箱一行，同品牌两个邮箱是两个服务商图标，未读计数用 tabular-nums 徽章', async () => {
    renderPage()
    expect(await screen.findByText('one@gmail.com')).toBeTruthy()
    expect(screen.getByText('two@gmail.com')).toBeTruthy()
    expect(screen.getAllByTitle('Gmail')).toHaveLength(2)

    const badge = await screen.findByText('7')
    // 白瓷未读徽章用 RollingNumber：等宽数字在数字外层容器上，内层只做垂直微滚。
    expect(badge.closest('.tabular-nums')).toBeTruthy()
  })

  it('未读邮件有墨蓝圆点并加粗，已读没有；选中行 aria-pressed 并带选中底', async () => {
    renderPage()
    const unreadSender = await screen.findByText('发件人 m-1')
    expect(unreadSender.className).toContain('font-bold')
    expect(screen.getByText('发件人 m-2').className).not.toContain('font-bold')
    expect(screen.getAllByTestId('unread-dot')).toHaveLength(1)

    const row = unreadSender.closest('button') as HTMLButtonElement
    fireEvent.click(row)
    await waitFor(() => expect(row.getAttribute('aria-pressed')).toBe('true'))
    // 选中行抬升为凸起白瓷瓷砖（M8-P07）。
    expect(row.className).toContain('bg-porcelain-raised')
    expect(row.className).toContain('shadow-porcelain-raised')
  })

  it('页面标题用衬线字体；MailNavPanel 与 InboxPage 协同渲染邮箱导航', async () => {
    renderPage()
    const heading = await screen.findByRole('heading', { level: 1, name: '收件箱' })
    expect(heading.className).toContain('font-serif')
    expect(screen.getByRole('navigation', { name: '邮箱导航' })).toBeTruthy()
  })

  it('不在收件箱视图时 MailNavPanel 不高亮任何导航行', async () => {
    const c = fakeClient() as unknown as UnifoldClient
    render(<MailNavPanel client={c} highlight={false} />, { wrapper })
    const nav = await screen.findByRole('navigation', { name: '邮箱导航' })
    const pressed = within(nav).queryAllByRole('button', { pressed: true })
    expect(pressed).toHaveLength(0)
  })
})

describe('ActionToolbar 图标按钮（M6-U02）', () => {
  it('整理动作是带 aria-label 的 ghost 图标按钮，永久删除用 destructive', () => {
    render(
      <ActionToolbar messages={[message('m-1', false)]} selectedIds={['m-1']} folderRole="trash"
        onToggleSelectAll={() => {}} onAction={() => {}} />,
    )
    const toolbar = screen.getByRole('toolbar')
    for (const name of ['标为已读', '标为未读', '加星标', '取消星标', '归档', '移入废纸篓']) {
      const button = within(toolbar).getByRole('button', { name })
      expect(button.className).toContain('hover:bg-muted')
      expect(button.querySelector('svg')).toBeTruthy()
      expect(button.textContent).toBe('')
    }
    expect(within(toolbar).getByRole('button', { name: '永久删除' }).className).toContain('bg-destructive')
  })
})
