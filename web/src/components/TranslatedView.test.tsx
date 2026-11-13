// @vitest-environment jsdom
import type { TranslateMessagePayload } from '@unifold/shared'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TranslatedView } from './TranslatedView'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function mockMatchMedia(matches: boolean) {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    configurable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  })
}

const baseTranslated: TranslateMessagePayload = {
  message_id: 'msg-1',
  target_locale: 'zh-CN',
  subject: '译文主题',
  text: '译文纯文本',
  html: '<p>译文 HTML</p><script>alert("xss")</script>',
}

describe('TranslatedView', () => {
  it('宽屏下左右并排渲染两个 iframe，且译文 html 中的 script 被消毒', () => {
    mockMatchMedia(true)
    render(
      <TranslatedView
        original={{ html: '<p>Original HTML</p>', plainText: 'Original' }}
        translated={baseTranslated}
        attachments={[]}
        attachmentUrl={() => '/att/1'}
        title="邮件正文"
      />,
    )

    expect(screen.getByText('原文')).toBeTruthy()
    expect(screen.getByText('译文')).toBeTruthy()
    expect(screen.getByText('译文主题')).toBeTruthy()

    const origFrame = screen.getByTitle('邮件正文') as HTMLIFrameElement
    const transFrame = screen.getByTitle('邮件正文 - 译文') as HTMLIFrameElement
    expect(origFrame.tagName).toBe('IFRAME')
    expect(transFrame.tagName).toBe('IFRAME')
    expect(transFrame.getAttribute('srcdoc')).toContain('译文 HTML')
    expect(transFrame.getAttribute('srcdoc')).not.toContain('<script')
    expect(transFrame.getAttribute('srcdoc')).not.toContain('alert("xss")')
  })

  it('窄屏下默认显示译文，可通过 role="tablist" 切换到原文', () => {
    mockMatchMedia(false)
    render(
      <TranslatedView
        original={{ html: '<p>Original HTML</p>', plainText: 'Original' }}
        translated={baseTranslated}
        attachments={[]}
        attachmentUrl={() => '/att/1'}
        title="邮件正文"
      />,
    )

    const tablist = screen.getByRole('tablist', { name: '切换原文和译文' })
    expect(tablist).toBeTruthy()

    const transTab = screen.getByRole('tab', { name: '译文' })
    const origTab = screen.getByRole('tab', { name: '原文' })
    expect(transTab.getAttribute('aria-selected')).toBe('true')
    expect(origTab.getAttribute('aria-selected')).toBe('false')
    expect(screen.getByTitle('邮件正文 - 译文')).toBeTruthy()
    expect(screen.queryByTitle('邮件正文')).toBeNull()

    fireEvent.click(origTab)
    expect(origTab.getAttribute('aria-selected')).toBe('true')
    expect(transTab.getAttribute('aria-selected')).toBe('false')
    expect(screen.getByTitle('邮件正文')).toBeTruthy()
    expect(screen.queryByTitle('邮件正文 - 译文')).toBeNull()
  })
})
