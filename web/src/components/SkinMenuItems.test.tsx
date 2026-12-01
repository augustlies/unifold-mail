// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { UserMenu } from '../App'
import { setLocalePreference } from '../appI18n'
import { SKIN_ATTRIBUTE, SKIN_STORAGE_KEY } from '../lib/skin'

function openMenu() {
  const trigger = screen.getByRole('button', { name: '账户菜单' })
  trigger.focus()
  fireEvent.keyDown(trigger, { key: 'Enter' })
}

beforeEach(() => {
  document.documentElement.removeAttribute(SKIN_ATTRIBUTE)
  window.localStorage.clear()
})

afterEach(() => {
  cleanup()
  setLocalePreference('zh-CN')
})

describe('账户菜单里的皮肤快捷切换', () => {
  it('三档单选，选万圣节后落到 <html data-theme> 并写入存储，再选回白瓷', async () => {
    render(<UserMenu username="admin" onOpenSettings={vi.fn()} onSignOut={vi.fn()} />)
    openMenu()

    const porcelain = await screen.findByRole('menuitemradio', { name: '默认（白瓷）' })
    const kiroween = screen.getByRole('menuitemradio', { name: '万圣节 Kiroween' })
    expect(screen.getAllByRole('menuitemradio')).toHaveLength(3)
    expect(screen.getByRole('menuitemradio', { name: '液态玻璃' }).getAttribute('aria-checked')).toBe('false')
    expect(porcelain.getAttribute('aria-checked')).toBe('true')
    expect(kiroween.getAttribute('aria-checked')).toBe('false')

    fireEvent.click(kiroween)
    expect(document.documentElement.getAttribute(SKIN_ATTRIBUTE)).toBe('kiroween')
    expect(window.localStorage.getItem(SKIN_STORAGE_KEY)).toBe('kiroween')

    // 重新挂载：菜单读到已存的皮肤，勾在万圣节上；再选回白瓷。
    cleanup()
    render(<UserMenu username="admin" onOpenSettings={vi.fn()} onSignOut={vi.fn()} />)
    openMenu()
    expect((await screen.findByRole('menuitemradio', { name: '万圣节 Kiroween' })).getAttribute('aria-checked')).toBe('true')
    fireEvent.click(screen.getByRole('menuitemradio', { name: '默认（白瓷）' }))
    expect(document.documentElement.getAttribute(SKIN_ATTRIBUTE)).toBeNull()
    expect(window.localStorage.getItem(SKIN_STORAGE_KEY)).toBe('porcelain')
  })

  it('选液态玻璃落 data-theme="glass"，重新挂载后勾在液态玻璃上', async () => {
    render(<UserMenu username="admin" onOpenSettings={vi.fn()} onSignOut={vi.fn()} />)
    openMenu()
    fireEvent.click(await screen.findByRole('menuitemradio', { name: '液态玻璃' }))
    expect(document.documentElement.getAttribute(SKIN_ATTRIBUTE)).toBe('glass')
    expect(window.localStorage.getItem(SKIN_STORAGE_KEY)).toBe('glass')
    cleanup()
    render(<UserMenu username="admin" onOpenSettings={vi.fn()} onSignOut={vi.fn()} />)
    openMenu()
    expect((await screen.findByRole('menuitemradio', { name: '液态玻璃' })).getAttribute('aria-checked')).toBe('true')
    expect(screen.getByRole('menuitemradio', { name: '默认（白瓷）' }).getAttribute('aria-checked')).toBe('false')
  })

  it('键盘可操作：回车打开菜单，项目带英文文案', async () => {
    setLocalePreference('en-US')
    render(<UserMenu username="admin" onOpenSettings={vi.fn()} onSignOut={vi.fn()} />)
    const trigger = screen.getByRole('button', { name: 'Account menu' })
    trigger.focus()
    fireEvent.keyDown(trigger, { key: 'Enter' })
    expect(await screen.findByRole('menuitemradio', { name: 'Kiroween (Halloween)' })).toBeTruthy()
    expect(screen.getByRole('menuitemradio', { name: 'Liquid Glass' })).toBeTruthy()
    expect(screen.getByText('Skin')).toBeTruthy()
  })
})
