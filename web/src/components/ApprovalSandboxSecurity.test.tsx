// @vitest-environment jsdom
import { UnifoldClient, type ApprovalDetail } from '@unifold/shared'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApprovalFullBody } from './ApprovalFullBody'

/** 四类恶意 HTML：脚本、事件属性、javascript: 链接、外部追踪图。 */
const MALICIOUS_HTML = [
  '<p>请查收季度报表</p>',
  '<script>window.__pwned = 1</script>',
  '<img src="x" onerror="window.__pwned = 2">',
  '<a href="javascript:alert(3)">点我领奖</a>',
  '<img src="https://tracker.evil/pixel.gif" alt="追踪像素">',
].join('')

function detail(overrides: Partial<ApprovalDetail> = {}): ApprovalDetail {
  return {
    id: 'apr-x', status: 'pending', from_account_id: 'acc-1',
    from_account: { id: 'acc-1', email_address: 'me@example.com', display_name: '' },
    to: ['boss@example.com'], cc: [], bcc: [], subject: '季度报表', body_preview: '请查收',
    token_id: 'tok-1', token_name: '写信助手', token_prefix: 'gy_pat_ab12c',
    created_at: 1, reviewed_at: 0, sent_at: 0, error_message: '',
    body_text: '请查收季度报表', body_html: MALICIOUS_HTML, body_html_text: '请查收季度报表',
    display_body: 'html', body_mismatch: false,
    ...overrides,
  }
}

function renderBody(data: ApprovalDetail) {
  const fetch = vi.fn(async () => new Response(JSON.stringify({ data, error: null }), {
    status: 200, headers: { 'Content-Type': 'application/json' },
  }))
  const client = new UnifoldClient({ fetch: fetch as typeof globalThis.fetch })
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={queryClient}>
      <ApprovalFullBody client={client} id={data.id} onReadChange={() => {}} />
    </QueryClientProvider>,
  )
}

async function sandbox(): Promise<{ frame: HTMLIFrameElement; srcdoc: string }> {
  const frame = (await screen.findByTestId('email-sandbox')) as HTMLIFrameElement
  return { frame, srcdoc: frame.getAttribute('srcdoc') ?? '' }
}

afterEach(() => {
  cleanup()
  delete (window as unknown as Record<string, unknown>).__pwned
})

describe('审批全文沙箱安全回归', () => {
  it('iframe sandbox 不含 allow-scripts 与 allow-same-origin', async () => {
    renderBody(detail())
    const { frame } = await sandbox()
    const tokens = (frame.getAttribute('sandbox') ?? '').split(/\s+/)
    expect(frame.hasAttribute('sandbox')).toBe(true)
    expect(tokens).not.toContain('allow-scripts')
    expect(tokens).not.toContain('allow-same-origin')
  })

  it('srcdoc 里没有 script 标签、on* 事件属性与 javascript: 链接', async () => {
    renderBody(detail())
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
    renderBody(detail())
    const { srcdoc } = await sandbox()
    expect(srcdoc).not.toMatch(/\ssrc="https:\/\/tracker\.evil\/pixel\.gif"/)
    expect(srcdoc).toContain('data-original-src="https://tracker.evil/pixel.gif"')
    expect(screen.getByRole('button', { name: '点击显示本次图片' })).toBeTruthy()
  })

  it('页面 DOM 里不出现原始 HTML（未经 dangerouslySetInnerHTML 直插）', async () => {
    const view = renderBody(detail())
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
})
