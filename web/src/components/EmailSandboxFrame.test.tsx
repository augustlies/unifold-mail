// @vitest-environment jsdom
import type { AttachmentMeta } from '@unifold/shared'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { EmailSandboxFrame, sanitizeEmailHtml } from './EmailSandboxFrame'

const LOGO: AttachmentMeta = {
  id: 'att-logo', user_id: 'u1', message_id: 'msg-1', imap_part_id: '2', filename: 'logo.png',
  content_type: 'image/png', encoding: 'base64', size_bytes: 12, content_id: '<logo@example>',
  is_inline: true, local_cache_path: '', last_accessed_at: null, created_at: 0,
}

const DATA_URL = 'data:image/png;base64,aW1hZ2UtYnl0ZXM='

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function imageResponse(ok: boolean, contentType: string, bytes = new TextEncoder().encode('image-bytes')) {
  return {
    ok,
    headers: { get: (name: string) => name.toLowerCase() === 'content-type' ? contentType : null },
    body: new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes)
        controller.close()
      },
    }),
  }
}

describe('EmailSandboxFrame sanitizeEmailHtml', () => {
  it('injects default sans-serif font stack and word wrapping in head', () => {
    const { html } = sanitizeEmailHtml('<p>Hello https://example.com/very/long/url</p>')
    expect(html).toContain('sans-serif')
    expect(html).toContain('overflow-wrap:break-word')
    expect(html).toContain('td,th{overflow-wrap:normal}')
    expect(html).not.toContain('overflow-wrap:anywhere')
    expect(html).not.toContain('word-break:break-word')
    expect(html.indexOf('<meta charset="utf-8">')).toBeLessThan(html.indexOf('<style>'))
  })

  it('preserves inline font-family on email elements', () => {
    const { html } = sanitizeEmailHtml('<p style="font-family:Georgia">Serif text</p>')
    expect(html).toContain('font-family:Georgia')
  })

  it('constrains Apple-style fixed-width tables, nested blocks, and images responsively', () => {
    const { html } = sanitizeEmailHtml(
      '<table width="640" style="width:640px"><tr><td>'
      + '<div style="width:620px">Apple Card</div><img width="1200" src="https://example.test/card.png">'
      + '</td></tr></table>',
    )

    expect(html).toContain('width="640"')
    expect(html).toContain('style="width:640px"')
    expect(html).toContain('width="1200"')
    expect(html).toContain('max-width:100%!important')
    expect(html).toContain('table,div{box-sizing:border-box;max-width:100%!important}')
    expect(html).toContain('img{box-sizing:border-box;max-width:100%!important;height:auto}')
    expect(html).toContain('Apple Card')
  })

  it('still strips script tags and event handler attributes', () => {
    const { html } = sanitizeEmailHtml(
      '<p onclick="alert(1)">Hi</p><script>alert(2)</script><img src="x" onerror="alert(3)">',
    )
    expect(html).not.toContain('<script')
    expect(html).not.toContain('onclick')
    expect(html).not.toContain('onerror')
  })
})


describe('EmailSandboxFrame CID 图片加载', () => {
  it('在父页面用同源认证请求加载 CID 图片，并在卸载时取消请求', async () => {
    const fetchMock = vi.fn().mockResolvedValue(imageResponse(true, 'image/png; charset=binary'))
    vi.stubGlobal('fetch', fetchMock)
    const attachmentUrl = vi.fn((attachment: AttachmentMeta) => `/api/v1/attachments/${attachment.id}/download?inline=1`)
    const { unmount } = render(
      <EmailSandboxFrame
        html='<p>正文</p><img src="cid:LOGO@example"><img src="cid:missing@example">'
        attachments={[LOGO]} attachmentUrl={attachmentUrl}
      />,
    )
    const frame = screen.getByTestId('email-sandbox')
    await waitFor(() => expect(frame.getAttribute('srcdoc')).toContain(DATA_URL))

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenCalledWith('/api/v1/attachments/att-logo/download?inline=1', {
      credentials: 'same-origin', redirect: 'error', signal: expect.any(AbortSignal),
    })
    expect(attachmentUrl).toHaveBeenCalledWith(LOGO)
    expect(frame.getAttribute('srcdoc')).not.toContain('/api/v1/attachments/')
    expect(frame.getAttribute('sandbox')).not.toContain('allow-scripts')
    expect(frame.getAttribute('sandbox')).not.toContain('allow-same-origin')
    expect(frame.getAttribute('referrerpolicy')).toBe('no-referrer')

    unmount()
    expect(fetchMock.mock.lastCall?.[1].signal.aborted).toBe(true)
  })

  it('does not render a failed inline-image request', async () => {
    let resolveResponse: (response: ReturnType<typeof imageResponse>) => void = () => undefined
    const fetchMock = vi.fn(() => new Promise<ReturnType<typeof imageResponse>>((resolve) => {
      resolveResponse = resolve
    }))
    vi.stubGlobal('fetch', fetchMock)
    const { unmount } = render(
      <EmailSandboxFrame html='<img src="cid:logo@example">' attachments={[LOGO]}
        attachmentUrl={(attachment) => `/api/v1/attachments/${attachment.id}/download?inline=1`} />,
    )
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    await act(async () => {
      resolveResponse(imageResponse(false, 'image/png'))
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(screen.getByTestId('email-sandbox').getAttribute('srcdoc')).not.toContain('data:image/')

    unmount()
  })

  it('rejects SVG even when an inline-image request succeeds', async () => {
    const fetchMock = vi.fn().mockResolvedValue(imageResponse(true, 'image/svg+xml'))
    vi.stubGlobal('fetch', fetchMock)
    render(
      <EmailSandboxFrame html='<img src="cid:logo@example">' attachments={[LOGO]}
        attachmentUrl={(attachment) => `/api/v1/attachments/${attachment.id}/download?inline=1`} />,
    )
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
    expect(screen.getByTestId('email-sandbox').getAttribute('srcdoc')).not.toContain('data:image/')
  })

  it('does not buffer a preview past its byte budget', async () => {
    const oversized = imageResponse(true, 'image/png', new Uint8Array(8 * 1024 * 1024 + 1))
    const fetchMock = vi.fn().mockResolvedValue(oversized)
    vi.stubGlobal('fetch', fetchMock)
    render(
      <EmailSandboxFrame html='<img src="cid:logo@example">' attachments={[LOGO]}
        attachmentUrl={(attachment) => `/api/v1/attachments/${attachment.id}/download?inline=1`} />,
    )
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
    expect(screen.getByTestId('email-sandbox').getAttribute('srcdoc')).not.toContain('data:image/')
  })

  it('keeps external images in the no-referrer iframe without fetching them in the parent', () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    render(<EmailSandboxFrame html='<img src="https://tracker.example/pixel.png">' />)
    const frame = screen.getByTestId('email-sandbox')
    expect(frame.getAttribute('srcdoc')).toContain('https://tracker.example/pixel.png')
    expect(frame.getAttribute('referrerpolicy')).toBe('no-referrer')
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
