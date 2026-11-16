// @vitest-environment jsdom
import type { MessageDetail, ThreadDetail, UnifoldClient } from '@unifold/shared'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ThreadReader } from './ThreadReader'
import { VerificationCodeBlock } from './VerificationCodeBlock'

const NOW = 1_760_000_000

function messageDetail(id: string, subject: string, verificationCode?: string): MessageDetail {
  return {
    message: {
      id, user_id: 'u1', account_id: 'acc-1', folder_id: 'f-1', remote_uid: 7, modseq: 3,
      message_id: `<${id}@example.com>`, x_gm_msgid: '', x_gm_thrid: '', thread_id: 'thr-1',
      in_reply_to: '', references_header: '', subject, from_name: 'Weeny', from_address: 'noreply@weeny.test',
      to_json: '["me@example.com"]', cc_json: '[]', bcc_json: '[]', reply_to_json: '',
      snippet: 'Your code: 492452 Expires in 10 minutes', body_fetched: true, is_read: true,
      is_starred: false, is_answered: false, is_draft: false, has_attachments: false,
      attachment_names: '', size_bytes: 4096, sent_at: NOW, received_at: NOW, created_at: NOW, updated_at: NOW,
    },
    body_plain: 'Your code: 492452 Expires in 10 minutes',
    body_html: '<p>Your code: 492452 Expires in 10 minutes</p>',
    attachments: [],
    ...(verificationCode === undefined ? {} : { verification_code: verificationCode }),
  }
}

function threadWith(detail: MessageDetail): ThreadDetail {
  return { thread_id: 'thr-1', messages: [detail] }
}

function fakeClient(thread: ThreadDetail) {
  return {
    getThread: vi.fn().mockResolvedValue(thread),
    attachmentDownloadUrl: vi.fn().mockReturnValue('/api/v1/attachments/x/download'),
  }
}

function renderReader(client: ReturnType<typeof fakeClient>) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={queryClient}>
      <ThreadReader client={client as unknown as UnifoldClient} threadId="thr-1" />
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  Object.assign(navigator, {
    clipboard: { writeText: vi.fn().mockResolvedValue(undefined) },
  })
})

afterEach(cleanup)

describe('VerificationCodeBlock', () => {
  it('大号显示验证码，点右侧白瓷复制按钮复制并提示已复制', async () => {
    render(<VerificationCodeBlock code="492452" />)

    expect(screen.getByText('验证码')).toBeTruthy()
    expect(screen.getByText('492452')).toBeTruthy()
    // 铭牌本身是白瓷实底容器，复制动作只由右侧按钮承担（不再整块可点）。
    const plaque = screen.getByTestId('reader-verification-code')
    expect(plaque.tagName).toBe('DIV')
    expect(plaque.className).toContain('bg-porcelain-raised')

    fireEvent.click(within(plaque).getByRole('button', { name: '复制验证码 492452' }))
    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledWith('492452'))
    // 复制反馈由按钮内的 aria-live 状态区播报（可见文案与 sr-only 文案同源）。
    await waitFor(() => expect(within(plaque).getByRole('status').textContent).toBe('已复制'))
  })

  it('剪贴板不可用时提示复制失败', async () => {
    Object.assign(navigator, {
      clipboard: { writeText: vi.fn().mockRejectedValue(new Error('denied')) },
    })
    render(<VerificationCodeBlock code="492452" />)

    fireEvent.click(screen.getByRole('button', { name: '复制验证码 492452' }))
    await waitFor(() =>
      expect(screen.getByRole('status').textContent).toBe('复制失败，请手动选中'),
    )
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith('492452')
  })

  it('没有码时不渲染任何内容', () => {
    const { container } = render(<VerificationCodeBlock code="" />)
    expect(container.innerHTML).toBe('')
    expect(screen.queryByTestId('reader-verification-code')).toBeNull()
  })
})

describe('ThreadReader 阅读区验证码块', () => {
  it('识别出码的信在正文上方显示验证码铭牌，点铭牌内按钮可复制', async () => {
    renderReader(fakeClient(threadWith(messageDetail('msg-1', '492452 — your weeny code', '492452'))))

    const entry = (await screen.findAllByTestId('thread-entry'))[0] as HTMLElement
    const block = within(entry).getByTestId('reader-verification-code')
    expect(block.textContent).toContain('492452')

    fireEvent.click(within(block).getByRole('button', { name: '复制验证码 492452' }))
    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledWith('492452'))
    await waitFor(() => expect(within(block).getByRole('status').textContent).toBe('已复制'))
  })

  it('没有识别出码的信不显示验证码块', async () => {
    renderReader(fakeClient(threadWith(messageDetail('msg-1', '发票通知'))))

    const entry = (await screen.findAllByTestId('thread-entry'))[0] as HTMLElement
    expect(within(entry).getByTestId('email-sandbox')).toBeTruthy()
    expect(within(entry).queryByTestId('reader-verification-code')).toBeNull()
    expect(screen.queryByTestId('reader-verification-code')).toBeNull()
  })
})
