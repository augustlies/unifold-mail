// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { t } from '../appI18n'
import { InstallAppButton } from './InstallAppButton'

const IOS_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'
const DESKTOP_UA =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36'

function mockUserAgent(userAgent: string) {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(userAgent)
}

function mockStandalone(standalone: boolean) {
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query: string) =>
      ({
        matches: standalone && query === '(display-mode: standalone)',
        media: query,
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
      }) as MediaQueryList,
  )
}

/** 派发一个假的 beforeinstallprompt 事件（Chromium 的安装提示事件）。 */
function fireBeforeInstallPrompt(prompt = vi.fn().mockResolvedValue(undefined)) {
  const event = new Event('beforeinstallprompt', { cancelable: true }) as Event & {
    prompt: () => Promise<void>
  }
  event.prompt = prompt
  act(() => {
    window.dispatchEvent(event)
  })
  return { event, prompt }
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('InstallAppButton 可安装', () => {
  it('未收到 beforeinstallprompt 时什么都不显示', () => {
    mockUserAgent(DESKTOP_UA)
    mockStandalone(false)
    const { container } = render(<InstallAppButton />)
    expect(container.innerHTML).toBe('')
  })

  it('派发 beforeinstallprompt 后出现「安装到桌面」按钮，并阻止浏览器默认提示条', () => {
    mockUserAgent(DESKTOP_UA)
    mockStandalone(false)
    render(<InstallAppButton />)
    const { event } = fireBeforeInstallPrompt()
    expect(event.defaultPrevented).toBe(true)
    expect(screen.getByRole('button').textContent).toBe(t('pwa.install'))
    expect(t('pwa.install')).toBe('安装到桌面')
  })

  it('点击按钮调用 prompt()，且安装框只弹一次', () => {
    mockUserAgent(DESKTOP_UA)
    mockStandalone(false)
    render(<InstallAppButton />)
    const { prompt } = fireBeforeInstallPrompt()

    fireEvent.click(screen.getByRole('button'))

    expect(prompt).toHaveBeenCalledTimes(1)
    // 事件已消费，按钮随之消失，避免重复弹框。
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('prompt() 抛错时不向外抛，界面不崩', () => {
    mockUserAgent(DESKTOP_UA)
    mockStandalone(false)
    render(<InstallAppButton />)
    fireBeforeInstallPrompt(vi.fn().mockRejectedValue(new Error('dismissed')))

    expect(() => fireEvent.click(screen.getByRole('button'))).not.toThrow()
  })

  it('appinstalled 事件后按钮消失', () => {
    mockUserAgent(DESKTOP_UA)
    mockStandalone(false)
    render(<InstallAppButton />)
    fireBeforeInstallPrompt()
    expect(screen.getByRole('button')).toBeTruthy()

    act(() => {
      window.dispatchEvent(new Event('appinstalled'))
    })

    expect(screen.queryByRole('button')).toBeNull()
  })
})

describe('InstallAppButton 已安装与 iOS', () => {
  it('display-mode: standalone 时不显示任何内容', () => {
    mockUserAgent(DESKTOP_UA)
    mockStandalone(true)
    const { container } = render(<InstallAppButton />)
    fireBeforeInstallPrompt()
    expect(container.innerHTML).toBe('')
  })

  it('iOS Safari 未安装时显示「分享 → 添加到主屏幕」提示，不显示按钮', () => {
    mockUserAgent(IOS_UA)
    mockStandalone(false)
    render(<InstallAppButton />)
    expect(screen.queryByRole('button')).toBeNull()
    expect(screen.getByText(t('pwa.iosInstallHint'))).toBeTruthy()
    expect(t('pwa.iosInstallHint')).toContain('添加到主屏幕')
  })

  it('iOS 已安装（独立窗口）时不显示提示', () => {
    mockUserAgent(IOS_UA)
    mockStandalone(true)
    const { container } = render(<InstallAppButton />)
    expect(container.innerHTML).toBe('')
  })

  it('桌面浏览器没有安装事件时既不显示按钮也不显示 iOS 提示', () => {
    mockUserAgent(DESKTOP_UA)
    mockStandalone(false)
    render(<InstallAppButton />)
    expect(screen.queryByText(t('pwa.iosInstallHint'))).toBeNull()
    expect(screen.queryByRole('button')).toBeNull()
  })
})
