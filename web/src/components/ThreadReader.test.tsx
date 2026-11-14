// @vitest-environment jsdom
import type { AttachmentMeta, MessageDetail, ThreadDetail, UnifoldClient } from '@unifold/shared'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useCompose } from '../hooks/useCompose'
import { EmailSandboxFrame, sanitizeEmailHtml } from './EmailSandboxFrame'
import { ThreadReader, formatMoment, formatRecipients, formatSize } from './ThreadReader'

const NOW = 1_760_000_000

function attachment(id: string, filename: string, extra: Partial<AttachmentMeta> = {}): AttachmentMeta {
  return {
    id, user_id: 'u1', message_id: 'msg-1', imap_part_id: '2', filename, content_type: 'application/pdf',
    encoding: 'base64', size_bytes: 2048, content_id: '', is_inline: false, local_cache_path: '',
    last_accessed_at: null, created_at: NOW, ...extra,
  }
}

function detail(id: string, subject: string, html: string, attachments: AttachmentMeta[] = []): MessageDetail {
  return {
    message: {
      id, user_id: 'u1', account_id: 'acc-1', folder_id: 'f-1', remote_uid: 7, modseq: 3,
      message_id: `<${id}@school.edu.cn>`, x_gm_msgid: '', x_gm_thrid: '', thread_id: 'thr-1',
      in_reply_to: '', references_header: '', subject, from_name: '教务处', from_address: 'office@school.edu.cn',
      to_json: '["me@school.edu.cn"]', cc_json: '[]', bcc_json: '[]', reply_to_json: '',
      snippet: `${subject} 的摘要`, body_fetched: true, is_read: true, is_starred: false, is_answered: false,
      is_draft: false, has_attachments: attachments.length > 0, attachment_names: '', size_bytes: 4096,
      sent_at: NOW, received_at: NOW, created_at: NOW, updated_at: NOW,
    },
    body_plain: `${subject} 纯文本`,
    body_html: html,
    attachments,
  }
}

const INVOICE = attachment('att-1', '发票.pdf')
const LOGO = attachment('att-2', 'logo.png', { content_id: '<logo@unifold>', is_inline: true, content_type: 'image/png' })

const THREAD: ThreadDetail = {
  thread_id: 'thr-1',
  messages: [
    detail('msg-1', '第一封：发票通知', '<p>历史正文一</p>'),
    detail('msg-2', '第二封：回复', '<p>历史正文二</p>'),
    detail('msg-3', '第三封：最新', '<p>最新正文</p><img src="cid:logo@unifold">', [INVOICE, LOGO]),
  ],
}

function fakeClient(thread: ThreadDetail = THREAD) {
  return {
    getThread: vi.fn().mockResolvedValue(thread),
    attachmentDownloadUrl: vi.fn().mockImplementation((id: string, opts?: { inline?: boolean }) =>
      opts?.inline ? `/api/v1/attachments/${id}/download?inline=1` : `/api/v1/attachments/${id}/download`),
  }
}

type FakeClient = ReturnType<typeof fakeClient>

function renderReader(client: FakeClient) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={queryClient}>
      <ThreadReader client={client as unknown as UnifoldClient} threadId="thr-1" />
    </QueryClientProvider>,
  )
}

afterEach(cleanup)

describe('EmailSandboxFrame 安全清洗', () => {
  it('移除 script、on* 事件属性与 iframe/form 等危险节点', () => {
    const { html } = sanitizeEmailHtml(
      '<p>正文</p><script>alert(1)</script><img src="x" onerror="alert(2)">'
      + '<iframe src="https://evil.test"></iframe><form action="/steal"><input name="p"></form>',
    )
    expect(html).not.toContain('<script')
    expect(html).not.toContain('alert(1)')
    expect(html).not.toContain('onerror')
    expect(html).not.toContain('<iframe')
    expect(html).not.toContain('<form')
    expect(html).toContain('正文')
  })

  it('外部图片默认保留原 src 且无 data-original-src', () => {
    const result = sanitizeEmailHtml('<p>hi</p><img src="https://tracker.evil/pixel.gif">')
    expect(result.html).toMatch(/\ssrc="https:\/\/tracker\.evil\/pixel\.gif"/)
    expect(result.html).not.toContain('data-original-src')
    expect(result.html).toContain('<meta name="referrer" content="no-referrer">')
  })

  it('cid 内嵌图映射为附件 inline 下载地址，未知 cid 不保留 src', () => {
    const urls: string[] = []
    const result = sanitizeEmailHtml('<img src="cid:logo@unifold"><img src="cid:missing@x">', {
      attachments: [LOGO],
      attachmentUrl: (item) => {
        urls.push(item.id)
        return `/api/v1/attachments/${item.id}/download?inline=1`
      },
    })
    expect(urls).toEqual(['att-2'])
    expect(result.html).toMatch(/\ssrc="\/api\/v1\/attachments\/att-2\/download\?inline=1"/)
    expect(result.html).not.toContain('cid:missing@x')
  })

  it('超链接强制 target=_blank 与 rel=noopener noreferrer', () => {
    const { html } = sanitizeEmailHtml('<a href="https://example.test">链接</a>')
    expect(html).toContain('target="_blank"')
    expect(html).toContain('rel="noopener noreferrer"')
  })

  it('内联样式里的外部 url() 默认保留', () => {
    const result = sanitizeEmailHtml(
      '<div style="background-image:url(\'https://tracker.evil/p.gif\')">正文</div>',
    )
    expect(result.html).toContain('tracker.evil')
    expect(result.html).toContain('正文')
  })

  it('svg / math / video / audio 等危险节点被整体移除', () => {
    const { html } = sanitizeEmailHtml(
      '<p>正文</p><svg><script>alert(1)</script></svg><math><mi>x</mi></math>'
      + '<video src="https://evil.test/a.mp4"></video><audio src="https://evil.test/a.mp3"></audio>',
    )
    expect(html).not.toContain('<svg')
    expect(html).not.toContain('alert(1)')
    expect(html).not.toContain('<math')
    expect(html).not.toContain('<video')
    expect(html).not.toContain('<audio')
    expect(html).toContain('正文')
  })

  it('iframe 使用受限 sandbox，严禁 allow-scripts 与 allow-same-origin', () => {
    render(<EmailSandboxFrame html="<p>正文</p>" />)
    const frame = screen.getByTestId('email-sandbox') as HTMLIFrameElement
    const sandbox = frame.getAttribute('sandbox') ?? ''
    expect(sandbox).toBe('allow-popups allow-popups-to-escape-sandbox')
    expect(sandbox).not.toContain('allow-scripts')
    expect(sandbox).not.toContain('allow-same-origin')
    expect(frame.getAttribute('srcdoc')).toContain('正文')
  })

  it('默认直接显示外部图片且不出现拦截提示条', () => {
    render(<EmailSandboxFrame html='<p>hi</p><img src="https://tracker.evil/pixel.gif">' />)
    const frame = screen.getByTestId('email-sandbox')
    expect(screen.queryByRole('status')).toBeNull()
    expect(frame.getAttribute('srcdoc')).toMatch(/\ssrc="https:\/\/tracker\.evil\/pixel\.gif"/)
    expect(frame.getAttribute('referrerpolicy')).toBe('no-referrer')
  })
})

describe('ThreadReader 对话串阅读器', () => {
  it('历史邮件默认折叠为一行，最新一封默认展开', async () => {
    const client = fakeClient()
    renderReader(client)

    await waitFor(() => expect(client.getThread).toHaveBeenCalledWith('thr-1'))
    const entries = await screen.findAllByTestId('thread-entry')
    expect(entries).toHaveLength(3)

    const [first, second, latest] = entries as [HTMLElement, HTMLElement, HTMLElement]
    expect(within(first).getByRole('button').getAttribute('aria-expanded')).toBe('false')
    expect(within(second).getByRole('button').getAttribute('aria-expanded')).toBe('false')
    expect(within(latest).getAllByRole('button')[0]!.getAttribute('aria-expanded')).toBe('true')

    expect(within(first).getByText('第一封：发票通知 的摘要')).toBeTruthy()
    expect(within(first).queryByTestId('email-sandbox')).toBeNull()
    expect(within(latest).getByTestId('email-sandbox').getAttribute('srcdoc')).toContain('最新正文')
  })

  it('点击折叠行可展开，再次点击可收起', async () => {
    renderReader(fakeClient())

    const entries = await screen.findAllByTestId('thread-entry')
    const first = entries[0] as HTMLElement
    fireEvent.click(within(first).getByRole('button'))

    expect(within(first).getByTestId('email-sandbox').getAttribute('srcdoc')).toContain('历史正文一')

    fireEvent.click(within(first).getAllByRole('button')[0]!)
    expect(within(first).queryByTestId('email-sandbox')).toBeNull()
  })

  it('附件卡片展示文件名、大小与类型，并链接到流式下载地址', async () => {
    const client = fakeClient()
    renderReader(client)

    const cards = await screen.findAllByTestId('attachment-card')
    expect(cards).toHaveLength(2)
    expect(cards[0]?.getAttribute('href')).toBe('/api/v1/attachments/att-1/download')
    expect(cards[1]?.getAttribute('href')).toBe('/api/v1/attachments/att-2/download')
    expect(cards[0]?.textContent).toContain('发票.pdf')
    expect(cards[0]?.textContent).toContain('2.0 KB')
    expect(cards[0]?.textContent).toContain('application/pdf')
    expect(client.attachmentDownloadUrl).toHaveBeenCalledWith('att-1')
  })

  it('内嵌 cid 图片使用 inline 下载地址', async () => {
    const client = fakeClient()
    renderReader(client)

    const latest = (await screen.findAllByTestId('thread-entry'))[2] as HTMLElement
    const srcdoc = within(latest).getByTestId('email-sandbox').getAttribute('srcdoc') ?? ''
    expect(srcdoc).toContain('/api/v1/attachments/att-2/download?inline=1')
    expect(client.attachmentDownloadUrl).toHaveBeenCalledWith('att-2', { inline: true })
  })

  it('对话加载失败时给出错误提示', async () => {
    const client = fakeClient()
    client.getThread.mockRejectedValueOnce(new Error('boom'))
    renderReader(client)

    expect(await screen.findByRole('alert')).toBeTruthy()
    expect(screen.getByText('会话加载失败')).toBeTruthy()
  })

  it('formatSize 覆盖 B / KB / MB 三档', () => {
    expect(formatSize(0)).toBe('0 B')
    expect(formatSize(512)).toBe('512 B')
    expect(formatSize(2048)).toBe('2.0 KB')
    expect(formatSize(5 * 1024 * 1024)).toBe('5.0 MB')
  })

  it('formatMoment 兼容毫秒时间戳并输出本地日期时间', () => {
    const formatted = formatMoment(1_762_653_600_000)
    expect(formatted.startsWith('2025-')).toBe(true)
    expect(formatted).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/)
    // 秒级旧数据与毫秒级新数据必须得到同一结果。
    expect(formatMoment(1_762_653_600)).toBe(formatted)
    expect(formatMoment(0)).toBe('')
  })

  it('formatRecipients 把收件人 JSON 格式化为可读文本', () => {
    expect(formatRecipients('[{"name":"张三","address":"zs@example.com"}]')).toBe('张三 <zs@example.com>')
    expect(formatRecipients('[{"address":"ls@example.com"}]')).toBe('ls@example.com')
    expect(formatRecipients('["me@school.edu.cn"]')).toBe('me@school.edu.cn')
    expect(formatRecipients('[{"name":"张三","address":"zs@example.com"},"ls@example.com"]'))
      .toBe('张三 <zs@example.com>、ls@example.com')
    expect(formatRecipients('[]')).toBe('—')
    expect(formatRecipients('')).toBe('—')
    expect(formatRecipients('not-json')).toBe('—')
  })

  it('展开的邮件把 to_json 渲染为可读收件人文本', async () => {
    const thread: ThreadDetail = {
      thread_id: 'thr-1',
      messages: [detail('msg-1', '发票通知', '<p>正文</p>')],
    }
    thread.messages[0]!.message.to_json = '[{"name":"张三","address":"zs@example.com"}]'
    thread.messages[0]!.message.cc_json = '[{"name":"李四","address":"ls@example.com"}]'
    renderReader(fakeClient(thread))

    const entry = (await screen.findAllByTestId('thread-entry'))[0] as HTMLElement
    expect(within(entry).getByText(/收件人：张三 <zs@example\.com>/)).toBeTruthy()
    expect(within(entry).getByText(/抄送：李四 <ls@example\.com>/)).toBeTruthy()
    expect(within(entry).queryByText(/\[\{/)).toBeNull()
  })

  it('会话请求挂起 15 秒后出现加载较慢提示与重试按钮', async () => {
    vi.useFakeTimers()
    try {
      const client = {
        ...fakeClient(),
        getThread: vi.fn().mockImplementation(() => new Promise(() => {})),
      }
      renderReader(client as unknown as ReturnType<typeof fakeClient>)

      expect(screen.queryByText('加载较慢，可以重试')).toBeNull()
      act(() => {
        vi.advanceTimersByTime(15_000)
      })
      expect(screen.getByText('加载较慢，可以重试')).toBeTruthy()
      const retry = screen.getByRole('button', { name: '重试' })
      await act(async () => {
        fireEvent.click(retry)
      })
      expect(client.getThread).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('纯文本里的 https 网址渲染为安全外链，javascript: 不变成链接，空主题显示（无主题）', async () => {
    const plainOnly = detail('msg-plain', '', '')
    plainOnly.body_html = ''
    plainOnly.body_plain = '请访问 https://example.com/docs?a=1 或忽略 javascript:alert(1)'
    const thread: ThreadDetail = {
      thread_id: 'thr-1',
      messages: [plainOnly],
    }
    renderReader(fakeClient(thread))

    const link = await screen.findByRole('link', { name: 'https://example.com/docs?a=1' })
    expect(screen.getByText('（无主题）')).toBeTruthy()
    expect(link.getAttribute('href')).toBe('https://example.com/docs?a=1')
    expect(link.getAttribute('target')).toBe('_blank')
    expect(link.getAttribute('rel')).toBe('noopener noreferrer nofollow')
    expect(screen.queryByRole('link', { name: /javascript:/i })).toBeNull()
  })

  it('翻译按钮位于顶部 header 内，正文下方不再有翻译按钮', async () => {
    renderReader(fakeClient())
    await screen.findByTitle(/msg-3/)
    const header = screen.getByRole('banner')
    expect(within(header).getByRole('button', { name: '翻译' })).toBeTruthy()
    expect(screen.getAllByRole('button', { name: '翻译' })).toHaveLength(1)
    const entries = screen.getAllByTestId('thread-entry')
    for (const entry of entries) {
      expect(within(entry).queryByRole('button', { name: '翻译' })).toBeNull()
    }
  })

  it('header 与展开正文底部各有回复/回复全部/转发三按钮，点回复调 openCompose', async () => {
    useCompose.getState().close()
    renderReader(fakeClient())
    await screen.findByTitle(/msg-3/)
    const header = screen.getByRole('banner')
    for (const label of ['回复', '回复全部', '转发']) {
      expect(within(header).getByRole('button', { name: label })).toBeTruthy()
    }
    const entries = screen.getAllByTestId('thread-entry')
    const latest = entries[2]!
    for (const label of ['回复', '回复全部', '转发']) {
      expect(within(latest).getByRole('button', { name: label })).toBeTruthy()
    }
    fireEvent.click(within(latest).getByRole('button', { name: '回复' }))
    const state = useCompose.getState()
    expect(state.open).toBe(true)
    expect(state.mode).toBe('reply')
    expect(state.detail?.message.id).toBe('msg-3')
  })

  it('头部主题独占一行且带 break-words，操作按钮在 reader-actions 内且窄屏只留图标', async () => {
    renderReader(fakeClient())
    await screen.findByTitle(/msg-3/)
    const heading = screen.getByRole('heading', { level: 2 })
    const actions = screen.getByTestId('reader-actions')
    expect(actions.contains(heading)).toBe(false)
    expect(heading.className).toContain('break-words')
    for (const label of ['回复', '回复全部', '转发', '翻译']) {
      const btn = within(actions).getByRole('button', { name: label })
      const span = within(btn).getByText(label)
      expect(span.className).toContain('hidden')
      expect(span.className).toContain('sm:inline')
    }
  })
})
