// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PorcelainToaster } from './PorcelainToaster'

// jsdom 没有 matchMedia，sonner 的深浅色监听会直接抛错。
beforeEach(() => {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: false, media: query, onchange: null,
    addEventListener: vi.fn(), removeEventListener: vi.fn(),
    addListener: vi.fn(), removeListener: vi.fn(), dispatchEvent: vi.fn(),
  }))
})

afterEach(() => {
  act(() => toast.dismiss())
  cleanup()
  document.documentElement.classList.remove('dark')
  vi.unstubAllGlobals()
})

/** sonner 用 setTimeout + flushSync 推通知，故弹一条后要让出一个宏任务。 */
async function show(fire: () => void) {
  await act(async () => {
    fire()
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

/** sonner 只在有通知时才渲染浮层容器，故断言前先弹一条。 */
function toasterList(): HTMLElement {
  const el = document.querySelector('[data-sonner-toaster]')
  expect(el).toBeTruthy()
  return el as HTMLElement
}

function toastItem(text: string): HTMLElement {
  const el = screen.getByText(text).closest('[data-sonner-toast]')
  expect(el).toBeTruthy()
  return el as HTMLElement
}

describe('PorcelainToaster', () => {
  it('挂载为独立浮层容器（toaster group），通知片带白瓷厚边与磨砂浮层类名', async () => {
    render(<PorcelainToaster />)
    await show(() => toast.success('已保存'))
    const list = toasterList()
    expect(list.className).toContain('toaster')
    expect(list.className).toContain('group')
    const item = toastItem('已保存')
    expect(item.className).toContain('group-[.toaster]:rounded-card')
    expect(item.className).toContain('group-[.toaster]:shadow-porcelain-float')
    expect(item.className).toContain('group-[.toaster]:backdrop-blur-[16px]')
    expect(item.className).toContain('group-[.toaster]:bg-[color:var(--glass-bg)]')
  })

  it('成功/警告/失败各挂龙泉绿、琥珀、钧红釉边变量', async () => {
    render(<PorcelainToaster />)
    await show(() => toast.success('已保存'))
    expect(toastItem('已保存').className).toContain('[--toast-glaze:hsl(var(--success)_/_0.55)]')
    await show(() => toast.warning('配额将满'))
    expect(toastItem('配额将满').className).toContain('[--toast-glaze:hsl(var(--warning)_/_0.55)]')
    await show(() => toast.error('发送失败'))
    expect(toastItem('发送失败').className).toContain('[--toast-glaze:hsl(var(--destructive)_/_0.55)]')
  })

  it('浅色默认 light，<html> 带 .dark 时切到深色', async () => {
    render(<PorcelainToaster />)
    await show(() => toast('已复制'))
    expect(toasterList().getAttribute('data-sonner-theme')).toBe('light')
    await act(async () => {
      document.documentElement.classList.add('dark')
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(toasterList().getAttribute('data-sonner-theme')).toBe('dark')
  })
})
