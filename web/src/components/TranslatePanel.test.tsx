// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { UnifoldApiError, type ThreadDetail, type TranslateMessagePayload, type UnifoldClient } from '@unifold/shared'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ThreadReader } from './ThreadReader'
import { TranslatePanel } from './TranslatePanel'

afterEach(cleanup)

function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  })
}

function renderWithQuery(ui: React.ReactElement) {
  const qc = createQueryClient()
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>)
}

describe('TranslatePanel', () => {
  it('点翻译调用一次、显示译文且原文 iframe 仍在；收起后再点不再请求', async () => {
    const threadDetail: ThreadDetail = {
      thread_id: 'th-1',
      messages: [
        {
          message: {
            id: 'msg-1',
            account_id: 'acc-1',
            folder_id: 'fld-1',
            thread_id: 'th-1',
            subject: 'Hello',
            from_name: 'Alice',
            from_address: 'alice@example.com',
            to_json: '[{"address":"bob@example.com"}]',
            cc_json: '[]',
            snippet: 'Hi there',
            received_at: 1763028000000,
            sent_at: 1763028000000,
            is_read: true,
            is_starred: false,
            has_attachments: false,
          } as ThreadDetail['messages'][number]['message'],
          body_plain: 'Original plain text',
          body_html: '<p>Original HTML</p>',
          attachments: [],
        },
      ],
    }

    const translated: TranslateMessagePayload = {
      message_id: 'msg-1',
      target_locale: 'zh-CN',
      subject: '你好',
      text: '这是翻译后的正文',
    }

    const translateMessage = vi.fn().mockResolvedValue(translated)
    const client = {
      getThread: vi.fn().mockResolvedValue(threadDetail),
      translateMessage,
      attachmentDownloadUrl: vi.fn().mockReturnValue('/api/v1/attachments/1'),
    } as unknown as UnifoldClient

    renderWithQuery(<ThreadReader client={client} threadId="th-1" />)

    const iframe = await screen.findByTitle(/msg-1/)
    expect(iframe).toBeTruthy()

    const btn = screen.getByRole('button', { name: '翻译' })
    fireEvent.click(btn)

    await waitFor(() => {
      expect(screen.getByText('译文（中文）')).toBeTruthy()
    })
    expect(screen.getByText('你好')).toBeTruthy()
    expect(screen.getByText('这是翻译后的正文')).toBeTruthy()
    expect(screen.getByText('译文由 AI 生成，原文保留在上方')).toBeTruthy()
    expect(screen.getByTitle(/msg-1/)).toBeTruthy()
    expect(translateMessage).toHaveBeenCalledTimes(1)
    expect(translateMessage).toHaveBeenCalledWith('msg-1', 'zh-CN')

    fireEvent.click(screen.getByRole('button', { name: '收起译文' }))
    expect(screen.queryByText('这是翻译后的正文')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: '翻译' }))
    expect(screen.getByText('这是翻译后的正文')).toBeTruthy()
    expect(translateMessage).toHaveBeenCalledTimes(1)
  })

  it('409 / 429 / 502 三种错误提示', async () => {
    const translateMessage = vi
      .fn()
      .mockRejectedValueOnce(new UnifoldApiError('AI_NOT_CONFIGURED', 'not configured', 409))
      .mockRejectedValueOnce(new UnifoldApiError('AI_DAILY_LIMIT', 'limit', 429))
      .mockRejectedValueOnce(new UnifoldApiError('AI_UPSTREAM_ERROR', '上游超时', 502))

    const client = { translateMessage } as unknown as UnifoldClient

    const { unmount } = renderWithQuery(<TranslatePanel client={client} messageId="m-409" />)
    fireEvent.click(screen.getByRole('button', { name: '翻译' }))
    await waitFor(() => expect(screen.getByText('还没有配置翻译服务')).toBeTruthy())
    expect(screen.getByRole('button', { name: '去设置' })).toBeTruthy()
    unmount()

    const { unmount: unmount429 } = renderWithQuery(<TranslatePanel client={client} messageId="m-429" />)
    fireEvent.click(screen.getByRole('button', { name: '翻译' }))
    await waitFor(() => expect(screen.getByText('今天的 AI 调用次数用完了')).toBeTruthy())
    unmount429()

    renderWithQuery(<TranslatePanel client={client} messageId="m-502" />)
    fireEvent.click(screen.getByRole('button', { name: '翻译' }))
    await waitFor(() => expect(screen.getByText('翻译失败：上游超时')).toBeTruthy())
    expect(screen.getByRole('button', { name: '重试' })).toBeTruthy()
  })

  it('译文里的 <script> 按文本显示不执行', async () => {
    const translateMessage = vi.fn().mockResolvedValue({
      message_id: 'm-xss',
      target_locale: 'zh-CN',
      subject: '安全测试',
      text: '正文 <script>alert(1)</script>',
    })
    const client = { translateMessage } as unknown as UnifoldClient

    const { container } = renderWithQuery(<TranslatePanel client={client} messageId="m-xss" />)
    fireEvent.click(screen.getByRole('button', { name: '翻译' }))

    await waitFor(() => {
      expect(screen.getByText('正文 <script>alert(1)</script>')).toBeTruthy()
    })
    expect(container.querySelector('script')).toBeNull()
  })
})
