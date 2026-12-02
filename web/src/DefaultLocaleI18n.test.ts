// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'

const STORAGE_KEY = 'unifold.locale'

/** Loads a fresh appI18n module so its module-level preference is re-read from storage and build env. */
async function loadAppI18n(buildLocale: string | undefined) {
  vi.resetModules()
  vi.stubEnv('VITE_DEFAULT_LOCALE', buildLocale ?? '')
  return import('./appI18n')
}

afterEach(() => {
  vi.unstubAllEnvs()
  window.localStorage.clear()
})

describe('build default locale (VITE_DEFAULT_LOCALE)', () => {
  it('uses en-US as the first-visit preference when the build says so', async () => {
    const mod = await loadAppI18n('en-US')
    expect(mod.getLocalePreference()).toBe('en-US')
  })

  it('keeps zh-CN when the build does not set it', async () => {
    const mod = await loadAppI18n(undefined)
    expect(mod.getLocalePreference()).toBe('zh-CN')
  })

  it('lets a saved preference win over the build default', async () => {
    window.localStorage.setItem(STORAGE_KEY, 'zh-CN')
    const mod = await loadAppI18n('en-US')
    expect(mod.getLocalePreference()).toBe('zh-CN')
  })
})

describe('document title and lang follow the active locale', () => {
  it('switches the tab title between the Chinese and English brand', async () => {
    const mod = await loadAppI18n('en-US')
    mod.setLocalePreference('en-US')
    expect(document.title).toBe('Unifold')
    expect(document.documentElement.lang).toBe('en-US')

    mod.setLocalePreference('zh-CN')
    expect(document.title).toBe('归一 Unifold')
    expect(document.documentElement.lang).toBe('zh-CN')
  })
})
