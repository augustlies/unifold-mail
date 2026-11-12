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
import { readLightTheme, THEME_STORAGE_KEY, ThemePicker } from './ThemePicker'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const VITE_CONFIG_PATH = path.resolve(HERE, '../../vite.config.ts')

afterEach(() => {
  cleanup()
  document.documentElement.classList.remove('theme-cream')
  window.localStorage.clear()
  vi.restoreAllMocks()
})

describe('ThemePicker', () => {
  it('defaults to white when localStorage is empty', () => {
    render(<ThemePicker />)
    const whiteBtn = screen.getByRole('button', { name: '纯白' })
    const creamBtn = screen.getByRole('button', { name: '米色' })
    expect(whiteBtn.getAttribute('aria-pressed')).toBe('true')
    expect(creamBtn.getAttribute('aria-pressed')).toBe('false')
    expect(document.documentElement.classList.contains('theme-cream')).toBe(false)
  })

  it('switches to cream and back to white', () => {
    render(<ThemePicker />)
    const whiteBtn = screen.getByRole('button', { name: '纯白' })
    const creamBtn = screen.getByRole('button', { name: '米色' })

    fireEvent.click(creamBtn)
    expect(document.documentElement.classList.contains('theme-cream')).toBe(true)
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('cream')
    expect(creamBtn.getAttribute('aria-pressed')).toBe('true')
    expect(whiteBtn.getAttribute('aria-pressed')).toBe('false')

    fireEvent.click(whiteBtn)
    expect(document.documentElement.classList.contains('theme-cream')).toBe(false)
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBeNull()
    expect(whiteBtn.getAttribute('aria-pressed')).toBe('true')
    expect(creamBtn.getAttribute('aria-pressed')).toBe('false')
  })

  it('reads pre-seeded cream from localStorage', () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, 'cream')
    expect(readLightTheme()).toBe('cream')

    render(<ThemePicker />)
    expect(screen.getByRole('button', { name: '米色' }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('button', { name: '纯白' }).getAttribute('aria-pressed')).toBe('false')
  })

  it('falls back to white when localStorage throws', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('storage blocked')
    })
    expect(readLightTheme()).toBe('white')
    render(<ThemePicker />)
    expect(screen.getByRole('button', { name: '纯白' }).getAttribute('aria-pressed')).toBe('true')
  })

  it('keeps pure white default and cream theme rules in vite.config.ts', () => {
    const src = fs.readFileSync(VITE_CONFIG_PATH, 'utf8')
    expect(src).toContain('.theme-cream')
    expect(src).toContain('--background: 40 25% 95.3%')
    expect(src).toContain('--background: 0 0% 100%')
    expect(src).toContain('unifold.web.theme')
  })
})
