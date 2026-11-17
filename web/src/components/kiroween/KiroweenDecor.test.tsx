// @vitest-environment jsdom
// @ts-expect-error node builtins are available in vitest
import fs from 'node:fs'
// @ts-expect-error node builtins are available in vitest
import path from 'node:path'
// @ts-expect-error node builtins are available in vitest
import { fileURLToPath } from 'node:url'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { KiroweenHeaderDecor, KiroweenLoginScene } from './KiroweenDecor'

const HERE = path.dirname(fileURLToPath(import.meta.url))

afterEach(() => {
  cleanup()
  document.documentElement.removeAttribute('data-theme')
})

function renderBoth() {
  return render(
    <>
      <KiroweenHeaderDecor />
      <KiroweenLoginScene />
    </>,
  )
}

describe('Kiroween 装饰', () => {
  it('默认白瓷皮肤下一个都不渲染', () => {
    const { container } = renderBoth()
    expect(container.innerHTML).toBe('')
  })

  it('万圣节皮肤下渲染，整块 aria-hidden 且不拦截点击', () => {
    document.documentElement.setAttribute('data-theme', 'kiroween')
    renderBoth()
    for (const id of ['kiroween-header-decor', 'kiroween-login-scene']) {
      const node = screen.getByTestId(id)
      expect(node.getAttribute('aria-hidden')).toBe('true')
      expect(node.className).toContain('kw-decor')
      for (const svg of node.querySelectorAll('svg')) {
        expect(svg.getAttribute('aria-hidden')).toBe('true')
        expect(svg.getAttribute('focusable')).toBe('false')
      }
      expect(node.querySelectorAll('button, a, input, [tabindex]').length).toBe(0)
    }
    // 登录场景在登录卡之下（z-0），窄屏不出现；顶部栏装饰占弹性空白、不脱离布局。
    expect(screen.getByTestId('kiroween-login-scene').className).toMatch(/\bz-0\b.*\bhidden\b.*\bmd:block\b/)
    expect(screen.getByTestId('kiroween-header-decor').className).toContain('flex-1')
  })

  it('跟着 <html data-theme> 切换出现与消失', async () => {
    renderBoth()
    expect(screen.queryByTestId('kiroween-header-decor')).toBeNull()
    act(() => document.documentElement.setAttribute('data-theme', 'kiroween'))
    await waitFor(() => expect(screen.getByTestId('kiroween-header-decor')).toBeTruthy())
    act(() => document.documentElement.removeAttribute('data-theme'))
    await waitFor(() => expect(screen.queryByTestId('kiroween-header-decor')).toBeNull())
  })

  it('装饰源码不写死颜色，只用 --kw-* 变量', () => {
    for (const file of ['KiroweenArt.tsx', 'KiroweenDecor.tsx']) {
      const source = fs.readFileSync(path.join(HERE, file), 'utf8')
      expect(source, file).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(/)
    }
    expect(fs.readFileSync(path.join(HERE, 'KiroweenArt.tsx'), 'utf8')).toContain('hsl(var(--kw-')
  })
})
