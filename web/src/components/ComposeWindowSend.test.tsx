// @vitest-environment jsdom
import type { Account, AttachmentMeta, ComposeUpload, Draft, SendResultPayload } from '@unifold/shared'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setLocalePreference } from '../appI18n'
import type { ComposeInitialState } from '../lib/composeInit'
import { ComposeWindow } from './ComposeWindow'
import { DESKTOP_MEDIA_QUERY } from './MobileMailNav'

function makeAccount(overrides: Partial<Account> = {}): Account {
  return {
    id: 'acc-1', user_id: 'u-1', email_address: 'me@example.com', display_name: 'Work', color: '#2563eb',
    provider_code: 'gmail', auth_type: 'password', imap_host: 'imap.example.com', imap_port: 993,
    imap_security: 'tls', imap_username: 'me@example.com', send_imap_id: false, receive_only: false,
    smtp_host: 'smtp.example.com', smtp_port: 465, smtp_security: 'tls', smtp_username: 'me@example.com',
    key_version: 1, sync_days: 30, sync_enabled: true, status: 'active', last_error: '', last_synced_at: 0,
    created_at: 0, updated_at: 0, ...overrides,
  }
}

function makeInitial(overrides: Partial<ComposeInitialState> = {}): ComposeInitialState {
  return {
    mode: 'new',
    fromAccountId: 'acc-1',
    fromFallbackReason: null,
    fromDisabledReason: null,
    to: ['bob@example.com'],
    cc: [],
    bcc: [],
    subject: '测试主题',
    bodyHtml: '<p>正文</p>',
    bodyText: '正文',
    inReplyToMessageId: null,
    forwardOfMessageId: null,
    forwardAttachments: [],
    ...overrides,
  }
}

function mockDesktop() {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: vi.fn((query: string) => ({
      matches: query === DESKTOP_MEDIA_QUERY,
      media: query, onchange: null,
      addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {},
      dispatchEvent: () => false,
    })),
  })
}

describe('ComposeWindowSend (M6-H09c)', () => {
  beforeEach(() => {
    setLocalePreference('zh-CN')
    mockDesktop()
  })

  afterEach(() => {
    vi.useRealTimers()
    cleanup()
  })

  it('2 秒防抖自动保存草稿，最小化/关闭时立即 flush', async () => {
    vi.useFakeTimers()
    const saveDraft = vi.fn(async (): Promise<Draft> => ({
      id: 'draft-100', user_id: 'u-1', account_id: 'acc-1', to: [], cc: [], bcc: [],
      subject: '改过', body_html: '', body_text: '正文', in_reply_to_message_id: '', created_at: 0, updated_at: 0,
    }))

    render(
      <ComposeWindow
        initial={makeInitial()}
        accounts={[makeAccount()]}
        onClose={vi.fn()}
        saveDraft={saveDraft}
      />,
    )

    fireEvent.change(screen.getByLabelText('主题'), { target: { value: '改过' } })
    expect(saveDraft).not.toHaveBeenCalled()

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000)
    })
    expect(saveDraft).toHaveBeenCalledTimes(1)
    expect(saveDraft).toHaveBeenLastCalledWith(expect.objectContaining({ subject: '改过' }))

    fireEvent.change(screen.getByLabelText('主题'), { target: { value: '再改' } })
    fireEvent.click(screen.getByRole('button', { name: '最小化' }))
    await act(async () => {
      await Promise.resolve()
    })
    expect(saveDraft).toHaveBeenCalledTimes(2)
    expect(saveDraft).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'draft-100', subject: '再改' }))
  })

  it('上传中禁用发送；发送请求带 attachment_ids 与 forward_attachment_ids', async () => {
    let resolveUpload!: (val: ComposeUpload) => void
    const uploadAttachment = vi.fn(() => new Promise<ComposeUpload>((resolve) => { resolveUpload = resolve }))
    const sendMessage = vi.fn(async (): Promise<SendResultPayload> => ({
      sent: true, status: 'sent', message_id: '<sent@example.com>', answered_message_id: '', skipped_append: false,
    }))
    const onClose = vi.fn()
    const onSentToast = vi.fn()

    const fwdAtt: AttachmentMeta = {
      id: 'att-fwd-1', user_id: 'u-1', message_id: 'msg-0', imap_part_id: '1.2', filename: 'report.pdf',
      content_type: 'application/pdf', encoding: 'base64', size_bytes: 1024, content_id: '', is_inline: false,
      local_cache_path: '', last_accessed_at: 0, created_at: 0,
    }

    const { container } = render(
      <ComposeWindow
        initial={makeInitial({ forwardOfMessageId: 'msg-0', forwardAttachments: [fwdAtt] })}
        accounts={[makeAccount()]}
        onClose={onClose}
        onSentToast={onSentToast}
        uploadAttachment={uploadAttachment}
        sendMessage={sendMessage}
      />,
    )

    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement
    const file = new File(['hello'], 'notes.txt', { type: 'text/plain' })
    fireEvent.change(fileInput, { target: { files: [file] } })

    const sendBtn = screen.getByRole('button', { name: '发送' }) as HTMLButtonElement
    expect(sendBtn.disabled).toBe(true)

    await act(async () => {
      resolveUpload({ id: 'up-1', filename: 'notes.txt', content_type: 'text/plain', size_bytes: 5 })
      await Promise.resolve()
    })

    await waitFor(() => expect(sendBtn.disabled).toBe(false))
    fireEvent.click(sendBtn)

    await waitFor(() => expect(sendMessage).toHaveBeenCalledTimes(1))
    expect(sendMessage).toHaveBeenCalledWith(expect.objectContaining({
      account_id: 'acc-1',
      to: ['bob@example.com'],
      attachment_ids: ['up-1'],
      forward_attachment_ids: ['att-fwd-1'],
      forward_of_message_id: 'msg-0',
    }))
    expect(onSentToast).toHaveBeenCalledWith('已发送')
    expect(onClose).toHaveBeenCalled()
  })

  it('发送失败时显示后端可读原因，内容与窗口保留', async () => {
    const sendMessage = vi.fn(async () => {
      throw new Error('SMTP 认证失败，请检查授权码')
    })
    const onClose = vi.fn()

    render(
      <ComposeWindow
        initial={makeInitial()}
        accounts={[makeAccount()]}
        onClose={onClose}
        sendMessage={sendMessage}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    await waitFor(() => expect(screen.getByText('SMTP 认证失败，请检查授权码')).toBeTruthy())
    expect(onClose).not.toHaveBeenCalled()
    expect((screen.getByLabelText('主题') as HTMLInputElement).value).toBe('测试主题')
  })

  it('21MB 文件前端拒绝不上传', () => {
    const uploadAttachment = vi.fn()
    const { container } = render(
      <ComposeWindow
        initial={makeInitial()}
        accounts={[makeAccount()]}
        onClose={vi.fn()}
        uploadAttachment={uploadAttachment}
      />,
    )

    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement
    const bigFile = new File(['x'], 'huge.zip', { type: 'application/zip' })
    Object.defineProperty(bigFile, 'size', { value: 21 * 1024 * 1024 })
    fireEvent.change(fileInput, { target: { files: [bigFile] } })

    expect(uploadAttachment).not.toHaveBeenCalled()
    expect(screen.getByText(/不能超过 20MB/)).toBeTruthy()
  })

  it('编辑后显示「未保存」，保存后显示「草稿已保存于」，再编辑回到「未保存」', async () => {
    vi.useFakeTimers()
    const saveDraft = vi.fn(async (): Promise<Draft> => ({
      id: 'draft-200', user_id: 'u-1', account_id: 'acc-1', to: [], cc: [], bcc: [],
      subject: '第一版', body_html: '', body_text: '正文', in_reply_to_message_id: '', created_at: 0, updated_at: 0,
    }))

    render(
      <ComposeWindow
        initial={makeInitial()}
        accounts={[makeAccount()]}
        onClose={vi.fn()}
        saveDraft={saveDraft}
      />,
    )

    fireEvent.change(screen.getByLabelText('主题'), { target: { value: '第一版' } })
    expect(screen.getByText('未保存')).toBeTruthy()

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000)
    })
    expect(screen.getByText(/草稿已保存于/)).toBeTruthy()

    fireEvent.change(screen.getByLabelText('主题'), { target: { value: '第二版' } })
    expect(screen.getByText('未保存')).toBeTruthy()
  })

  it('在途保存未返回时继续修改并 flush，等待结束后会串联保存最新改动', async () => {
    vi.useFakeTimers()
    let resolveFirst!: (d: Draft) => void
    const saveDraft = vi.fn()
      .mockImplementationOnce(() => new Promise<Draft>((resolve) => { resolveFirst = resolve }))
      .mockImplementationOnce(async (req): Promise<Draft> => ({
        id: req.id ?? 'draft-300', user_id: 'u-1', account_id: 'acc-1', to: [], cc: [], bcc: [],
        subject: req.subject, body_html: '', body_text: '正文', in_reply_to_message_id: '', created_at: 0, updated_at: 0,
      }))

    render(
      <ComposeWindow
        initial={makeInitial()}
        accounts={[makeAccount()]}
        onClose={vi.fn()}
        saveDraft={saveDraft}
      />,
    )

    fireEvent.change(screen.getByLabelText('主题'), { target: { value: '第一次' } })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000)
    })
    expect(saveDraft).toHaveBeenCalledTimes(1)

    fireEvent.change(screen.getByLabelText('主题'), { target: { value: '最新改动' } })
    fireEvent.click(screen.getByRole('button', { name: '最小化' }))

    await act(async () => {
      resolveFirst({
        id: 'draft-300', user_id: 'u-1', account_id: 'acc-1', to: [], cc: [], bcc: [],
        subject: '第一次', body_html: '', body_text: '正文', in_reply_to_message_id: '', created_at: 0, updated_at: 0,
      })
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(saveDraft).toHaveBeenCalledTimes(2)
    expect(saveDraft).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'draft-300', subject: '最新改动' }))
  })
})
