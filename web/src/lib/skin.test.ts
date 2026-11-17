// @vitest-environment jsdom
// @ts-expect-error node builtins are available in vitest
import fs from 'node:fs'
// @ts-expect-error node builtins are available in vitest
import path from 'node:path'
// @ts-expect-error node builtins are available in vitest
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { applySkin, defaultSkin, normalizeSkin, readSkin, setSkinAttribute, SKIN_STORAGE_KEY } from './skin'

const VITE_CONFIG = fs.readFileSync(
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../vite.config.ts'),
  'utf8',
)
const root = () => document.documentElement

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  window.localStorage.clear()
  root().removeAttribute('data-theme')
})

describe('皮肤默认值与存储', () => {
  it('没设 VITE_DEFAULT_SKIN 也没存过时是白瓷', () => {
    expect(defaultSkin()).toBe('porcelain')
    expect(readSkin()).toBe('porcelain')
  })

  it('VITE_DEFAULT_SKIN=kiroween 时默认万圣节，其他值仍是白瓷', () => {
    vi.stubEnv('VITE_DEFAULT_SKIN', 'kiroween')
    expect(readSkin()).toBe('kiroween')
    vi.stubEnv('VITE_DEFAULT_SKIN', 'pumpkin')
    expect(readSkin()).toBe('porcelain')
    vi.stubEnv('VITE_DEFAULT_SKIN', '')
    expect(readSkin()).toBe('porcelain')
  })

  it('存过的选择永远优先于构建默认值，包括显式的白瓷', () => {
    vi.stubEnv('VITE_DEFAULT_SKIN', 'kiroween')
    window.localStorage.setItem(SKIN_STORAGE_KEY, 'porcelain')
    expect(readSkin()).toBe('porcelain')
    vi.stubEnv('VITE_DEFAULT_SKIN', '')
    window.localStorage.setItem(SKIN_STORAGE_KEY, 'kiroween')
    expect(readSkin()).toBe('kiroween')
  })

  it('不认识的存储值忽略，回落构建默认值', () => {
    window.localStorage.setItem(SKIN_STORAGE_KEY, 'cream')
    expect(readSkin()).toBe('porcelain')
    expect(normalizeSkin('kiroween')).toBe('kiroween')
    expect(normalizeSkin(null)).toBeNull()
  })

  it('存储不可用时回落构建默认值，切换仍对当前会话生效', () => {
    vi.stubEnv('VITE_DEFAULT_SKIN', 'kiroween')
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked') })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked') })
    expect(readSkin()).toBe('kiroween')
    expect(() => applySkin('porcelain')).not.toThrow()
    expect(root().hasAttribute('data-theme')).toBe(false)
  })
})

describe('皮肤落到 <html data-theme>', () => {
  it('applySkin 切换属性并写存储，与 .dark 类互不影响', () => {
    root().classList.add('dark')
    applySkin('kiroween')
    expect(root().getAttribute('data-theme')).toBe('kiroween')
    expect(root().classList.contains('dark')).toBe(true)
    expect(window.localStorage.getItem(SKIN_STORAGE_KEY)).toBe('kiroween')

    applySkin('porcelain')
    expect(root().hasAttribute('data-theme')).toBe(false)
    expect(window.localStorage.getItem(SKIN_STORAGE_KEY)).toBe('porcelain')
    root().classList.remove('dark')
  })

  it('setSkinAttribute 只改属性不写存储', () => {
    setSkinAttribute('kiroween')
    expect(root().getAttribute('data-theme')).toBe('kiroween')
    expect(window.localStorage.getItem(SKIN_STORAGE_KEY)).toBeNull()
  })

  it('首帧内联脚本读同一个存储键，并注入构建默认值', () => {
    expect(VITE_CONFIG).toContain("localStorage.getItem('unifold.web.skin')")
    expect(VITE_CONFIG).toContain("v === 'kiroween' || v === 'porcelain'")
    expect(VITE_CONFIG).toContain("setAttribute('data-theme', 'kiroween')")
    expect(VITE_CONFIG).toContain('VITE_DEFAULT_SKIN')
    expect(VITE_CONFIG).toContain("value === 'kiroween' ? 'kiroween' : ''")
  })
})
