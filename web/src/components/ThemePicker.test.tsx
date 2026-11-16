// @vitest-environment jsdom
// @ts-expect-error node builtins are available in vitest
import fs from 'node:fs'
// @ts-expect-error node builtins are available in vitest
import path from 'node:path'
// @ts-expect-error node builtins are available in vitest
import { fileURLToPath } from 'node:url'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import '../appI18n'
import { readThemePreference, THEME_STORAGE_KEY, ThemePicker } from './ThemePicker'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const VITE_CONFIG_PATH = path.resolve(HERE, '../../vite.config.ts')
const PORCELAIN_CSS_PATH = path.resolve(HERE, '../styles/porcelain.css')

/** jsdom 没有 matchMedia：按需注入系统深浅色。 */
function mockSystemDark(dark: boolean) {
  window.matchMedia = vi.fn((query: string) => ({
    matches: query === '(prefers-color-scheme: dark)' ? dark : false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })) as unknown as typeof window.matchMedia
}

function resetRootClasses() {
  document.documentElement.classList.remove('dark', 'light', 'theme-cream')
}

afterEach(() => {
  cleanup()
  resetRootClasses()
  window.localStorage.clear()
  vi.restoreAllMocks()
  delete (window as { matchMedia?: unknown }).matchMedia
})

const option = (name: string) => screen.getByRole('button', { name })

describe('ThemePicker 三档外观', () => {
  it('无存储值时默认跟随系统，三档瓷片齐全且不写存储', () => {
    render(<ThemePicker />)
    expect(option('跟随系统').getAttribute('aria-pressed')).toBe('true')
    expect(option('白瓷（浅色）').getAttribute('aria-pressed')).toBe('false')
    expect(option('墨釉（深色）').getAttribute('aria-pressed')).toBe('false')
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBeNull()
    expect(document.documentElement.classList.contains('dark')).toBe(false)
  })

  it('切到墨釉加 .dark 并写 dark，切到白瓷改 .light 并写 light', () => {
    render(<ThemePicker />)

    fireEvent.click(option('墨釉（深色）'))
    expect(document.documentElement.classList.contains('dark')).toBe(true)
    expect(document.documentElement.classList.contains('light')).toBe(false)
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark')
    expect(option('墨釉（深色）').getAttribute('aria-pressed')).toBe('true')

    fireEvent.click(option('白瓷（浅色）'))
    expect(document.documentElement.classList.contains('dark')).toBe(false)
    expect(document.documentElement.classList.contains('light')).toBe(true)
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('light')
    expect(option('白瓷（浅色）').getAttribute('aria-pressed')).toBe('true')
  })

  it('切回跟随系统时清掉存储值与手动档位类', () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, 'dark')
    render(<ThemePicker />)
    expect(option('墨釉（深色）').getAttribute('aria-pressed')).toBe('true')

    fireEvent.click(option('跟随系统'))
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBeNull()
    expect(document.documentElement.classList.contains('dark')).toBe(false)
    expect(document.documentElement.classList.contains('light')).toBe(false)
  })

  it('跟随系统时按系统深浅色落 .dark', () => {
    mockSystemDark(true)
    render(<ThemePicker />)
    fireEvent.click(option('跟随系统'))
    expect(document.documentElement.classList.contains('dark')).toBe(true)
    expect(document.documentElement.classList.contains('light')).toBe(false)
  })

  it('手动白瓷在系统深色下仍保持浅色', () => {
    mockSystemDark(true)
    render(<ThemePicker />)
    fireEvent.click(option('白瓷（浅色）'))
    expect(document.documentElement.classList.contains('dark')).toBe(false)
    expect(document.documentElement.classList.contains('light')).toBe(true)
  })

  it('历史 cream 存储值平滑视为白瓷浅色', () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, 'cream')
    expect(readThemePreference()).toBe('light')

    render(<ThemePicker />)
    expect(option('白瓷（浅色）').getAttribute('aria-pressed')).toBe('true')
    expect(option('跟随系统').getAttribute('aria-pressed')).toBe('false')
  })

  it('存储不可用时回退跟随系统', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('storage blocked')
    })
    expect(readThemePreference()).toBe('system')
    render(<ThemePicker />)
    expect(option('跟随系统').getAttribute('aria-pressed')).toBe('true')
  })

  it('首帧内联脚本认 light/dark/cream 三种存储值，令牌仍兼容 theme-cream', () => {
    const config = fs.readFileSync(VITE_CONFIG_PATH, 'utf8')
    const tokens = fs.readFileSync(PORCELAIN_CSS_PATH, 'utf8')
    expect(config).toContain('unifold.web.theme')
    expect(config).toContain("s === 'dark'")
    expect(config).toContain("s === 'light'")
    expect(config).toContain("s === 'cream'")
    expect(tokens).toContain(':root, :root.theme-cream {')
  })
})
