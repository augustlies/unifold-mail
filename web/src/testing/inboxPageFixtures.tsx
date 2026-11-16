import type {
  Account, Folder, MessageDetail, MessageList, MessageSummary, ThreadDetail, UnifoldClient,
} from '@unifold/shared'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import { vi } from 'vitest'
import { MailNavPanel } from '../components/MailNavPanel'
import { InboxPage } from '../pages/InboxPage'

export const NOW = Math.floor(Date.now() / 1000)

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
export const DEDUPED: MessageSummary = {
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

export function page(messages: MessageSummary[], nextCursor = ''): MessageList {
  return { messages, next_cursor: nextCursor, total: messages.length }
}

export function fakeClient() {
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

export type FakeClient = ReturnType<typeof fakeClient>

export function renderPage(client: FakeClient) {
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

export function lastParams(client: FakeClient): Record<string, unknown> {
  const calls = client.listMessages.mock.calls
  return (calls[calls.length - 1] as unknown[])[0] as Record<string, unknown>
}
