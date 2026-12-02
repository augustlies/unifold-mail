import { describe, expect, it } from 'vitest'
import { buildDefaultLocale } from './defaultLocale'

describe('buildDefaultLocale (VITE_DEFAULT_LOCALE)', () => {
  it('accepts only en-US and zh-CN', () => {
    expect(buildDefaultLocale('en-US')).toBe('en-US')
    expect(buildDefaultLocale('zh-CN')).toBe('zh-CN')
  })

  it('falls back to zh-CN when unset, empty or unknown', () => {
    expect(buildDefaultLocale(undefined)).toBe('zh-CN')
    expect(buildDefaultLocale('')).toBe('zh-CN')
    expect(buildDefaultLocale('en')).toBe('zh-CN')
    expect(buildDefaultLocale('EN-US')).toBe('zh-CN')
    expect(buildDefaultLocale('system')).toBe('zh-CN')
  })
})
