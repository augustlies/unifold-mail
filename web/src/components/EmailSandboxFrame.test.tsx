// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { sanitizeEmailHtml } from './EmailSandboxFrame'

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

  it('still strips script tags and event handler attributes', () => {
    const { html } = sanitizeEmailHtml(
      '<p onclick="alert(1)">Hi</p><script>alert(2)</script><img src="x" onerror="alert(3)">',
    )
    expect(html).not.toContain('<script')
    expect(html).not.toContain('onclick')
    expect(html).not.toContain('onerror')
  })
})
