// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { initialViewFromUrl, pushViewUrl, UserMenu } from './App'

afterEach(() => {
  cleanup()
  window.history.replaceState(null, '', '/')
})

describe('App 视图与地址栏双向同步', () => {
  it('按 ?view= 恢复视图，并兼容旧链接 ?tab=approvals 与 ?tab=其他', () => {
    expect(initialViewFromUrl('')).toBe('inbox')
    expect(initialViewFromUrl('?view=approvals')).toBe('approvals')
    expect(initialViewFromUrl('?view=security&tab=tokens')).toBe('security')
    expect(initialViewFromUrl('?tab=approvals')).toBe('approvals')
    expect(initialViewFromUrl('?tab=tokens')).toBe('security')
    expect(initialViewFromUrl('?view=unknown')).toBe('inbox')
  })

  it('从设置页或审批页切回收件箱后，地址栏不再残留 tab 或 approval 参数', () => {
    window.history.replaceState(null, '', '/?view=security&tab=account')
    pushViewUrl('inbox')
    expect(window.location.search).toBe('?view=inbox')

    window.history.replaceState(null, '', '/?view=approvals&approval=apr-1')
    pushViewUrl('inbox')
    expect(window.location.search).toBe('?view=inbox')

    pushViewUrl('security', { tab: 'account' })
    expect(window.location.search).toBe('?view=security&tab=account')
  })

  it('从手机收件箱 ?view=inbox&m=folder&id=x&t=th1 切到设置后，地址栏不再有 m/id/t', () => {
    window.history.replaceState(null, '', '/?view=inbox&m=folder&id=x&t=th1')
    pushViewUrl('security')
    expect(window.location.search).toBe('?view=security')
  })
})

describe('UserMenu 全局用户菜单', () => {
  it('显示用户名，点击「设置」与「退出登录」分别触发对应回调', async () => {
    const onOpenSettings = vi.fn()
    const onSignOut = vi.fn()
    render(<UserMenu username="alice" onOpenSettings={onOpenSettings} onSignOut={onSignOut} />)

    const trigger = screen.getByRole('button', { name: '账户菜单' })
    expect(trigger.textContent).toContain('alice')

    fireEvent.keyDown(trigger, { key: 'ArrowDown' })

    const signOutItem = await screen.findByRole('menuitem', { name: '退出登录' })
    fireEvent.click(signOutItem)
    expect(onSignOut).toHaveBeenCalledTimes(1)

    fireEvent.keyDown(trigger, { key: 'ArrowDown' })
    const settingsItem = await screen.findByRole('menuitem', { name: '设置' })
    fireEvent.click(settingsItem)
    expect(onOpenSettings).toHaveBeenCalledTimes(1)
  })
})
