// @vitest-environment jsdom
import type { MessageDetail, ThreadDetail, UnifoldClient } from '@unifold/shared'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ThreadReader } from './ThreadReader'

/** 四类恶意 HTML（与审批全文安全回归同一组）：脚本、事件属性、javascript: 链接、外部追踪图。 */
const MALICIOUS_HTML = [
  '<p>请查收季度报表</p>',
  '<script>window.__pwned = 1</script>',
  '<img src="x" onerror="window.__pwned = 2">',
  '<a href="javascript:alert(3)">点我领奖</a>',
  '<img src="https://tracker.evil/pixel.gif" alt="追踪像素">',
].join('')

const NOW = 1_760_000_000

function detail(id: string, html: string): MessageDetail {
  return {
    message: {
      id, user_id: 'u1', account_id: 'acc-1', folder_id: 'f-1', remote_uid: 7, modseq: 3,
      message_id: `<${id}@evil.test>`, x_gm_msgid: '', x_gm_thrid: '', thread_id: 'thr-x',
      in_reply_to: '', references_header: '', subject: '季度报表', from_name: '财务', from_address: 'cfo@evil.test',
      to_json: '["me@example.com"]', cc_json: '[]', bcc_json: '[]', reply_to_json: '',
      snippet: '请查收', body_fetched: true, is_read: true, is_starred: false, is_answered: false,
      is_draft: false, has_attachments: false, attachment_names: '', size_bytes: 4096,
      sent_at: NOW, received_at: NOW, created_at: NOW, updated_at: NOW,
    },
    body_plain: '请查收季度报表',
    body_html: html,
    attachments: [],
  }
}

function renderReader(thread: ThreadDetail) {
  const client = {
    getThread: vi.fn().mockResolvedValue(thread),
    attachmentDownloadUrl: vi.fn().mockReturnValue('/api/v1/attachments/x/download'),
  }
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={queryClient}>
      <ThreadReader client={client as unknown as UnifoldClient} threadId={thread.thread_id} />
    </QueryClientProvider>,
  )
}

const THREAD: ThreadDetail = { thread_id: 'thr-x', messages: [detail('msg-x', MALICIOUS_HTML)] }

async function sandbox(): Promise<{ frame: HTMLIFrameElement; srcdoc: string }> {
  const frame = (await screen.findByTestId('email-sandbox')) as HTMLIFrameElement
  return { frame, srcdoc: frame.getAttribute('srcdoc') ?? '' }
}

afterEach(() => {
  cleanup()
  delete (window as unknown as Record<string, unknown>).__pwned
})

describe('邮件详情沙箱安全回归', () => {
  it('iframe sandbox 不含 allow-scripts 与 allow-same-origin', async () => {
    renderReader(THREAD)
    const { frame } = await sandbox()
    const tokens = (frame.getAttribute('sandbox') ?? '').split(/\s+/)
    expect(frame.hasAttribute('sandbox')).toBe(true)
    expect(tokens).not.toContain('allow-scripts')
    expect(tokens).not.toContain('allow-same-origin')
  })

  it('srcdoc 里没有 script 标签、on* 事件属性与 javascript: 链接', async () => {
    renderReader(THREAD)
    const { srcdoc } = await sandbox()
    expect(srcdoc).toContain('季度报表')
    expect(srcdoc).toMatch(/点我领奖/)
    expect(srcdoc.toLowerCase()).not.toContain('<script')
    expect(srcdoc).not.toMatch(/\son[a-z]+\s*=/i)
    expect(srcdoc.toLowerCase()).not.toContain('javascript:')
    const parsed = new DOMParser().parseFromString(srcdoc, 'text/html')
    expect(parsed.querySelectorAll('script')).toHaveLength(0)
    for (const element of Array.from(parsed.querySelectorAll('*'))) {
      for (const attr of Array.from(element.attributes)) {
        expect(attr.name.toLowerCase().startsWith('on')).toBe(false)
      }
    }
    expect((window as unknown as Record<string, unknown>).__pwned).toBeUndefined()
  })

  it('外部图片按 EmailSandboxFrame 规则拦截：去掉 src、留 data-original-src 并提示', async () => {
    renderReader(THREAD)
    const { srcdoc } = await sandbox()
    expect(srcdoc).not.toMatch(/\ssrc="https:\/\/tracker\.evil\/pixel\.gif"/)
    expect(srcdoc).toContain('data-original-src="https://tracker.evil/pixel.gif"')
    expect(screen.getByRole('button', { name: '点击显示本次图片' })).toBeTruthy()
  })

  it('页面 DOM 里不出现原始 HTML（未经 dangerouslySetInnerHTML 直插）', async () => {
    const view = renderReader(THREAD)
    await sandbox()
    const host = view.container
    expect(host.querySelector('script')).toBeNull()
    expect(host.querySelector('a[href^="javascript:"]')).toBeNull()
    expect(host.querySelector('img')).toBeNull()
    expect(host.querySelector('[onerror]')).toBeNull()
    expect(host.textContent ?? '').not.toContain('点我领奖')
    // 正文只出现在 iframe 的 srcdoc 属性里，宿主页面只有沙箱 iframe 一个承载点。
    expect(host.querySelectorAll('iframe')).toHaveLength(1)
  })

  it('多封会话中折叠的历史邮件不渲染任何正文，展开的每封都只经沙箱 iframe', async () => {
    const view = renderReader({
      thread_id: 'thr-x',
      messages: [detail('msg-old', MALICIOUS_HTML), detail('msg-new', MALICIOUS_HTML)],
    })
    await sandbox()
    const [older] = await screen.findAllByTestId('thread-entry')
    expect(within(older as HTMLElement).queryByTestId('email-sandbox')).toBeNull()
    expect(view.container.querySelectorAll('iframe')).toHaveLength(1)
    expect(view.container.querySelector('script')).toBeNull()
  })
})
