// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import i18n from 'i18next'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  LOCALE_STORAGE_KEY,
  getLocalePreference,
  setLocalePreference,
  t,
  useLocale,
} from './appI18n'

function mockLanguages(languages: readonly string[]) {
  vi.spyOn(navigator, 'languages', 'get').mockReturnValue(languages as string[])
}

afterEach(() => {
  vi.restoreAllMocks()
  setLocalePreference('zh-CN')
  localStorage.clear()
})

describe('appI18n 共享词典', () => {
  it('vitest 下默认固定 zh-CN 取词', () => {
    expect(i18n.language).toBe('zh-CN')
    expect(t('nav.inbox')).toBe('收件箱')
    expect(t('nav.mainNav')).toBe('主导航')
    expect(t('app.logout')).toBe('退出登录')
  })

  it('t 支持第二个插值参数', () => {
    expect(t('mail.list.total', { count: 3 })).toBe('共 3 封')
    setLocalePreference('en-US')
    expect(t('mail.list.total', { count: 3 })).toBe('3 messages')
  })

  it("setLocalePreference('en-US') 切换英文并更新 localStorage 与 <html lang>", () => {
    const locale = setLocalePreference('en-US')
    expect(locale).toBe('en-US')
    expect(t('nav.inbox')).toBe('Inbox')
    expect(localStorage.getItem(LOCALE_STORAGE_KEY)).toBe('en-US')
    expect(document.documentElement.lang).toBe('en-US')
    expect(getLocalePreference()).toBe('en-US')
  })

  it('切回 zh-CN 后恢复中文', () => {
    setLocalePreference('en-US')
    setLocalePreference('zh-CN')
    expect(t('nav.accounts')).toBe('邮箱账号')
    expect(document.documentElement.lang).toBe('zh-CN')
  })

  it('system 偏好按 navigator.languages 解析为英文', () => {
    mockLanguages(['en-GB', 'zh-CN'])
    expect(setLocalePreference('system')).toBe('en-US')
    expect(t('nav.security')).toBe('Settings')
    expect(localStorage.getItem(LOCALE_STORAGE_KEY)).toBe('system')
    expect(getLocalePreference()).toBe('system')
  })

  it('system 偏好遇到 zh* 浏览器语言解析为中文', () => {
    setLocalePreference('en-US')
    mockLanguages(['zh-TW', 'en-US'])
    expect(setLocalePreference('system')).toBe('zh-CN')
    expect(t('nav.inbox')).toBe('收件箱')
    expect(document.documentElement.lang).toBe('zh-CN')
  })

  it('system 偏好在浏览器语言列表为空时回退中文', () => {
    setLocalePreference('en-US')
    mockLanguages([])
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('')
    expect(setLocalePreference('system')).toBe('zh-CN')
  })

  it('localStorage 写入抛异常时不崩，只在内存中生效', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError')
    })
    expect(() => setLocalePreference('en-US')).not.toThrow()
    expect(getLocalePreference()).toBe('en-US')
    expect(t('nav.inbox')).toBe('Inbox')
    expect(document.documentElement.lang).toBe('en-US')
  })

  it('useLocale 订阅 languageChanged 并随切换更新', () => {
    const { result, unmount } = renderHook(() => useLocale())
    expect(result.current).toBe('zh-CN')
    act(() => {
      setLocalePreference('en-US')
    })
    expect(result.current).toBe('en-US')
    act(() => {
      setLocalePreference('zh-CN')
    })
    expect(result.current).toBe('zh-CN')
    unmount()
  })
})

describe('appI18n 初始化', () => {
  afterEach(() => {
    vi.resetModules()
  })

  it('读取本地保存的偏好，vitest 下界面仍固定 zh-CN', async () => {
    localStorage.setItem(LOCALE_STORAGE_KEY, 'en-US')
    vi.resetModules()
    const fresh = await import('./appI18n')
    expect(fresh.getLocalePreference()).toBe('en-US')
    expect(fresh.t('nav.inbox')).toBe('收件箱')
  })

  it('本地保存的值非法时按 zh-CN 处理', async () => {
    localStorage.setItem(LOCALE_STORAGE_KEY, 'fr-FR')
    vi.resetModules()
    const fresh = await import('./appI18n')
    expect(fresh.getLocalePreference()).toBe('zh-CN')
  })

  it('浏览器 en-US 且没存过偏好时默认 zh-CN', async () => {
    mockLanguages(['en-US', 'en'])
    vi.resetModules()
    const fresh = await import('./appI18n')
    expect(fresh.getLocalePreference()).toBe('zh-CN')
    expect(fresh.t('nav.inbox')).toBe('收件箱')
  })

  it('localStorage 读取抛异常时不崩', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('SecurityError')
    })
    vi.resetModules()
    const fresh = await import('./appI18n')
    expect(fresh.getLocalePreference()).toBe('zh-CN')
    expect(fresh.t('nav.inbox')).toBe('收件箱')
  })
})
