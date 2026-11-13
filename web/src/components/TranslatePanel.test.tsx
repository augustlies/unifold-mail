// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { UnifoldApiError, type ThreadDetail, type TranslateMessagePayload, type UnifoldClient } from '@unifold/shared'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ThreadReader } from './ThreadReader'
import { TranslateButton, TranslateErrorAlert, useMessageTranslation } from './TranslatePanel'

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

function ErrorHarness({ client }: { client: UnifoldClient }) {
  const state = useMessageTranslation(client, 'msg-1')
  return (
    <div>
      <TranslateButton
        isPending={state.isPending}
        hasData={Boolean(state.data)}
        open={state.open}
        onClick={state.start}
      />
      {state.error ? <TranslateErrorAlert error={state.error} onRetry={state.start} /> : null}
    </div>
  )
}

describe('TranslatePanel', () => {
  it('点翻译调用一次、显示译文；点显示原文切回后再点翻译不重复请求', async () => {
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
      html: '<p>这是翻译后的正文</p>',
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
      expect(screen.getByRole('button', { name: '显示原文' })).toBeTruthy()
    })
    expect(screen.getByText('你好')).toBeTruthy()
    expect(translateMessage).toHaveBeenCalledTimes(1)
    expect(translateMessage).toHaveBeenCalledWith('msg-1', 'zh-CN')

    fireEvent.click(screen.getByRole('button', { name: '显示原文' }))
    expect(screen.getByRole('button', { name: '翻译' })).toBeTruthy()
    expect(screen.queryByText('你好')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: '翻译' }))
    expect(screen.getByText('你好')).toBeTruthy()
    expect(translateMessage).toHaveBeenCalledTimes(1)
  })

  it('409 / 429 / 502 三种错误提示', async () => {
    const translateMessage = vi
      .fn()
      .mockRejectedValueOnce(new UnifoldApiError('AI_NOT_CONFIGURED', 'not configured', 409))
      .mockRejectedValueOnce(new UnifoldApiError('AI_DAILY_LIMIT', 'limit', 429))
      .mockRejectedValueOnce(new UnifoldApiError('AI_UPSTREAM_ERROR', '上游超时', 502))

    const client = { translateMessage } as unknown as UnifoldClient

    renderWithQuery(<ErrorHarness client={client} />)

    fireEvent.click(screen.getByRole('button', { name: '翻译' }))
    await waitFor(() => {
      expect(screen.getByText('还没有配置翻译服务')).toBeTruthy()
    })
    expect(screen.getByRole('button', { name: '去设置' })).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: '翻译' }))
    await waitFor(() => {
      expect(screen.getByText('今天的 AI 调用次数用完了')).toBeTruthy()
    })

    fireEvent.click(screen.getByRole('button', { name: '翻译' }))
    await waitFor(() => {
      expect(screen.getByText('翻译失败：上游超时')).toBeTruthy()
    })
    expect(screen.getByRole('button', { name: '重试' })).toBeTruthy()
  })
})
