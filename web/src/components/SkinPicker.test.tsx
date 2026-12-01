// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import '../appI18n'
import { SKIN_STORAGE_KEY } from '../lib/skin'
import { ThemePicker } from './ThemePicker'

afterEach(() => {
  cleanup()
  vi.unstubAllEnvs()
  window.localStorage.clear()
  document.documentElement.removeAttribute('data-theme')
  document.documentElement.classList.remove('dark', 'light')
})

const option = (name: string) => screen.getByRole('button', { name })

describe('外观卡片里的皮肤选择', () => {
  it('三档皮肤在外观卡片里，默认白瓷按下', () => {
    render(<ThemePicker />)
    const group = screen.getByRole('group', { name: '皮肤' })
    expect(group.querySelectorAll('button').length).toBe(3)
    expect(option('默认（白瓷）').getAttribute('aria-pressed')).toBe('true')
    expect(option('万圣节 Kiroween').getAttribute('aria-pressed')).toBe('false')
    expect(option('液态玻璃').getAttribute('aria-pressed')).toBe('false')
    expect(window.localStorage.getItem(SKIN_STORAGE_KEY)).toBeNull()
  })

  it('选万圣节加 data-theme 并存储，切回默认去掉属性并显式存 porcelain', async () => {
    render(<ThemePicker />)
    fireEvent.click(option('万圣节 Kiroween'))
    expect(document.documentElement.getAttribute('data-theme')).toBe('kiroween')
    expect(window.localStorage.getItem(SKIN_STORAGE_KEY)).toBe('kiroween')
    expect((await screen.findByRole('button', { name: '万圣节 Kiroween', pressed: true }))).toBeTruthy()

    fireEvent.click(option('默认（白瓷）'))
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false)
    expect(window.localStorage.getItem(SKIN_STORAGE_KEY)).toBe('porcelain')
    expect((await screen.findByRole('button', { name: '默认（白瓷）', pressed: true }))).toBeTruthy()
  })

  it('皮肤与深浅色正交：切皮肤不动 .dark，切深浅色不动皮肤', () => {
    render(<ThemePicker />)
    fireEvent.click(option('深色'))
    fireEvent.click(option('万圣节 Kiroween'))
    expect(document.documentElement.classList.contains('dark')).toBe(true)
    fireEvent.click(option('浅色'))
    expect(document.documentElement.classList.contains('dark')).toBe(false)
    expect(document.documentElement.getAttribute('data-theme')).toBe('kiroween')
  })

  it('选液态玻璃加 data-theme="glass" 并存储，与深色正交，再切到万圣节', async () => {
    render(<ThemePicker />)
    fireEvent.click(option('深色'))
    fireEvent.click(option('液态玻璃'))
    expect(document.documentElement.getAttribute('data-theme')).toBe('glass')
    expect(document.documentElement.classList.contains('dark')).toBe(true)
    expect(window.localStorage.getItem(SKIN_STORAGE_KEY)).toBe('glass')
    expect((await screen.findByRole('button', { name: '液态玻璃', pressed: true }))).toBeTruthy()
    expect(option('默认（白瓷）').getAttribute('aria-pressed')).toBe('false')

    fireEvent.click(option('万圣节 Kiroween'))
    expect(document.documentElement.getAttribute('data-theme')).toBe('kiroween')
    expect((await screen.findByRole('button', { name: '液态玻璃', pressed: false }))).toBeTruthy()
  })

  it('液态玻璃的色块是写死的 Parchment + Action Blue 示意色', () => {
    render(<ThemePicker />)
    const swatch = option('液态玻璃').querySelector('span[aria-hidden="true"][style]') as HTMLElement | null
    expect(swatch?.getAttribute('style')).toMatch(/#f5f5f7.*#0066cc/i)
  })

  it('页面已是万圣节皮肤时选择器显示万圣节按下', () => {
    document.documentElement.setAttribute('data-theme', 'kiroween')
    render(<ThemePicker />)
    expect(option('万圣节 Kiroween').getAttribute('aria-pressed')).toBe('true')
  })
})
