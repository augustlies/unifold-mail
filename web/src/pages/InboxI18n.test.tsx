// @vitest-environment jsdom
import '../testing/resizeObserverStub'
import type { Account, Folder, MessageList, MessageSummary, UnifoldClient } from '@unifold/shared'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { setLocalePreference } from '../appI18n'
import { RecipientInput } from '../components/RecipientInput'
import { MailNavPanel } from '../components/MailNavPanel'
import { InboxPage } from './InboxPage'

const NOW = 1_760_000_000
const CJK = /[\u4e00-\u9fa5]/

function account(id: string, email: string): Account {
  return {
    id, user_id: 'u1', email_address: email, display_name: email, color: '#3B82F6',
    provider_code: 'custom', auth_type: 'password', imap_host: 'imap.example.test', imap_port: 993,
    imap_security: 'tls', imap_username: email, send_imap_id: false, receive_only: false,
    smtp_host: '', smtp_port: 465, smtp_security: 'tls', smtp_username: '', key_version: 1,
    sync_days: 30, sync_enabled: true, status: 'active', last_error: '', last_synced_at: NOW,
    created_at: NOW, updated_at: NOW,
  }
}

function folder(id: string, accountId: string, role: Folder['role'], name: string): Folder {
  return {
    id, user_id: 'u1', account_id: accountId, remote_name: name, display_name: name, role,
    sync_enabled: true, uid_validity: 1, uid_next: 10, highest_modseq: 10, unread_count: 0,
    total_count: 1, created_at: NOW, updated_at: NOW,
  }
}

const ACCOUNTS = [account('acc-1', 'me@gmail.com')]

const MESSAGE: MessageSummary = {
  id: 'msg-1', user_id: 'u1', account_id: 'acc-1', folder_id: 'f-1', remote_uid: 7, modseq: 3,
  message_id: '<invoice-1@example.test>', x_gm_msgid: '', x_gm_thrid: '', thread_id: 'thr-1',
  in_reply_to: '', references_header: '', subject: 'Invoice notice', from_name: 'Billing',
  from_address: 'billing@example.test', to_json: '[]', cc_json: '[]', bcc_json: '[]',
  reply_to_json: '[]', snippet: 'Your invoice is attached.', body_fetched: false, is_read: true,
  is_starred: false, is_answered: false, is_draft: false, has_attachments: false,
  attachment_names: '', size_bytes: 1024, sent_at: NOW, received_at: NOW, created_at: NOW,
  updated_at: NOW, locations: [{ account_id: 'acc-1', folder_id: 'f-1', folder_role: 'inbox' }],
  thread_count: 1,
}

function page(messages: MessageSummary[]): MessageList {
  return { messages, next_cursor: '', total: messages.length }
}

function fakeClient() {
  return {
    listAccounts: vi.fn().mockResolvedValue({ accounts: ACCOUNTS, total: ACCOUNTS.length }),
    listFolders: vi.fn().mockResolvedValue({
      folders: [folder('f-1', 'acc-1', 'inbox', 'Inbox'), folder('f-2', 'acc-1', 'sent', 'Sent')],
      total: 2,
    }),
    listMessages: vi.fn().mockResolvedValue(page([MESSAGE])),
    getThread: vi.fn().mockResolvedValue({ thread_id: 'thr-1', messages: [] }),
    attachmentDownloadUrl: vi.fn().mockImplementation((id: string) => `/api/v1/attachments/${id}/download`),
    syncAccount: vi.fn().mockResolvedValue({
      account_id: 'acc-1', status: 'ok', message: 'ok', synced: true, started_at: NOW,
    }),
  }
}

type FakeClient = ReturnType<typeof fakeClient>

function renderPage(client: FakeClient) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <MailNavPanel client={client as unknown as UnifoldClient} highlight />
      <InboxPage client={client as unknown as UnifoldClient} />
    </QueryClientProvider>,
  )
}

/** 受控包装：模拟 ComposeModal 里 value/onChange 的真实用法。 */
function ControlledRecipient() {
  const [value, setValue] = useState<string[]>([])
  return <RecipientInput label="To" value={value} onChange={setValue} />
}

function recipientInput(): HTMLInputElement {
  return screen.getByRole('textbox') as HTMLInputElement
}

afterEach(() => {
  cleanup()
  setLocalePreference('zh-CN')
})

describe('收件箱与收件人输入双语化', () => {
  it('英文界面下 RecipientInput 的删除按钮、非法提示与去重提示均为英文', () => {
    setLocalePreference('en-US')
    const { container } = render(<ControlledRecipient />)

    fireEvent.change(recipientInput(), { target: { value: 'a@x.com' } })
    fireEvent.keyDown(recipientInput(), { key: 'Enter' })
    expect(screen.getByLabelText('Remove a@x.com')).toBeTruthy()

    fireEvent.change(recipientInput(), { target: { value: 'A@X.com' } })
    fireEvent.keyDown(recipientInput(), { key: 'Enter' })
    expect(screen.getByRole('status').textContent).toBe('Ignored 1 duplicate addresses')

    fireEvent.change(recipientInput(), { target: { value: 'not-an-email' } })
    fireEvent.keyDown(recipientInput(), { key: 'Enter' })
    expect(screen.getByRole('alert').textContent).toBe('Invalid email address: not-an-email')
    expect(CJK.test(container.textContent ?? '')).toBe(false)
  })

  it('英文界面下 InboxPage 的阅读面板提示与邮箱加载失败提示均为英文', async () => {
    setLocalePreference('en-US')
    const client = fakeClient()
    client.listAccounts.mockRejectedValue(new Error('boom'))
    const { container } = renderPage(client)

    expect(await screen.findByRole('alert')).toHaveProperty(
      'textContent',
      'Could not load mailboxes',
    )
    expect(screen.getByLabelText('Message details')).toBeTruthy()
    expect(
      screen.getByText('Pick a message from the list on the left to read the full conversation here.'),
    ).toBeTruthy()
    expect(CJK.test(container.textContent ?? '')).toBe(false)
  })

  it('英文界面下批量整理失败提示为英文', async () => {
    setLocalePreference('en-US')
    const client = fakeClient()
    const { container } = renderPage(client)

    fireEvent.click(await screen.findByText('Invoice notice'))
    await waitFor(() => expect(client.getThread).toHaveBeenCalledWith('thr-1'))

    // 客户端没有 batchAction 时，整理操作以「接口不可用」失败并展示英文提示。
    fireEvent.click(within(screen.getByRole('toolbar')).getByRole('button', { name: 'Archive' }))

    expect(await screen.findByText('Bulk actions are unavailable')).toBeTruthy()
    expect(CJK.test(container.textContent ?? '')).toBe(false)
  })

  it('切回中文后恢复中文文案', async () => {
    setLocalePreference('zh-CN')
    const client = fakeClient()
    client.listAccounts.mockRejectedValue(new Error('boom'))
    renderPage(client)

    expect(await screen.findByRole('alert')).toHaveProperty('textContent', '邮箱列表加载失败')
    expect(screen.getByLabelText('邮件详情')).toBeTruthy()
    expect(screen.getByText('从左侧列表选择一封邮件，即可在这里阅读完整对话。')).toBeTruthy()
  })
})
