// @vitest-environment jsdom
import type { AttachmentMeta, MessageDetail, ThreadDetail, UnifoldClient } from '@unifold/shared'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { setLocalePreference } from '../appI18n'
import { ActionToolbar } from './ActionToolbar'
import { EmailSandboxFrame } from './EmailSandboxFrame'
import { ThreadReader } from './ThreadReader'

const NOW = 1_760_000_000
const CJK = /[\u4e00-\u9fa5]/

function attachment(id: string, filename: string): AttachmentMeta {
  return {
    id, user_id: 'u1', message_id: 'msg-1', imap_part_id: '2', filename,
    content_type: 'application/pdf', encoding: 'base64', size_bytes: 2048, content_id: '',
    is_inline: false, local_cache_path: '', last_accessed_at: null, created_at: NOW,
  }
}

function detail(id: string, subject: string, html: string, attachments: AttachmentMeta[] = []): MessageDetail {
  return {
    message: {
      id, user_id: 'u1', account_id: 'acc-1', folder_id: 'f-1', remote_uid: 7, modseq: 3,
      message_id: `<${id}@example.test>`, x_gm_msgid: '', x_gm_thrid: '', thread_id: 'thr-1',
      in_reply_to: '', references_header: '', subject, from_name: '', from_address: '',
      to_json: '["me@example.test"]', cc_json: '[]', bcc_json: '[]', reply_to_json: '',
      snippet: '', body_fetched: true, is_read: true, is_starred: false, is_answered: false,
      is_draft: false, has_attachments: attachments.length > 0, attachment_names: '',
      size_bytes: 4096, sent_at: NOW, received_at: NOW, created_at: NOW, updated_at: NOW,
    },
    body_plain: 'plain body',
    body_html: html,
    attachments,
  }
}

const THREAD: ThreadDetail = {
  thread_id: 'thr-1',
  messages: [
    detail('msg-1', '', '<p>older</p>'),
    detail('msg-2', '', '<p>latest</p><img src="https://tracker.evil/pixel.gif">', [attachment('att-1', '')]),
  ],
}

function fakeClient() {
  return {
    getThread: vi.fn().mockResolvedValue(THREAD),
    attachmentDownloadUrl: vi.fn().mockImplementation((id: string) => `/api/v1/attachments/${id}/download`),
  }
}

type FakeClient = ReturnType<typeof fakeClient>

function renderReader(client: FakeClient) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={queryClient}>
      <ThreadReader client={client as unknown as UnifoldClient} threadId="thr-1" />
    </QueryClientProvider>,
  )
}

function renderToolbar() {
  return render(
    <ActionToolbar
      messages={[]}
      selectedIds={['m-1', 'm-2']}
      folderRole="trash"
      errorMessage="boom"
      onToggleSelectAll={() => {}}
      onAction={() => {}}
      onDismissError={() => {}}
    />,
  )
}

afterEach(() => {
  cleanup()
  setLocalePreference('zh-CN')
})

describe('邮件读写区域双语化', () => {
  it('英文界面下 ThreadReader 只输出英文文案', async () => {
    setLocalePreference('en-US')
    const { container } = renderReader(fakeClient())

    expect(await screen.findByLabelText('Message details')).toBeTruthy()
    expect(await screen.findByText('2 messages')).toBeTruthy()
    expect(screen.getByText('(No subject)')).toBeTruthy()
    expect(screen.getByText('(No preview)')).toBeTruthy()
    expect(screen.getAllByText('(Unknown sender)')).toHaveLength(2)
    expect(screen.getByText(/To: me@example\.test/)).toBeTruthy()
    expect(screen.getByLabelText('Attachments')).toBeTruthy()
    expect(screen.getByText('Unnamed attachment')).toBeTruthy()
    expect(screen.getByText('External images were blocked to protect your privacy')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Show images for this message' })).toBeTruthy()
    expect(screen.getByTitle('Message body msg-2')).toBeTruthy()
    expect(CJK.test(container.textContent ?? '')).toBe(false)
  })

  it('英文界面下 ActionToolbar 只输出英文文案', () => {
    setLocalePreference('en-US')
    const { container } = renderToolbar()

    expect(screen.getByRole('toolbar', { name: 'Message actions' })).toBeTruthy()
    expect(screen.getByText('2 selected')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Mark as read' }).getAttribute('title'))
      .toBe('Mark as read (shortcut r)')
    expect(screen.getByRole('button', { name: 'Mark as unread' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Star' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Unstar' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Archive' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Move to trash' })).toBeTruthy()
    expect(screen.getByLabelText('Move to folder')).toBeTruthy()
    expect(screen.getByText('Move to folder…')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Delete permanently' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Dismiss' })).toBeTruthy()
    expect(CJK.test(container.textContent ?? '')).toBe(false)
  })

  it('英文界面下 EmailSandboxFrame 默认标题与提示均为英文', () => {
    setLocalePreference('en-US')
    const { container } = render(
      <EmailSandboxFrame html={'<p>hi</p><img src="https://tracker.evil/pixel.gif">'} />,
    )

    expect(screen.getByTitle('Message body')).toBeTruthy()
    expect(screen.getByText('External images were blocked to protect your privacy')).toBeTruthy()
    expect(CJK.test(container.textContent ?? '')).toBe(false)
  })

  it('切回中文后恢复中文文案', async () => {
    setLocalePreference('zh-CN')
    renderReader(fakeClient())

    expect(await screen.findByLabelText('邮件详情')).toBeTruthy()
    await waitFor(() => expect(screen.getByText('2 封')).toBeTruthy())
    expect(screen.getByText('（无主题）')).toBeTruthy()
    expect(screen.getByText('为保护隐私已拦截外部图片')).toBeTruthy()
  })
})
