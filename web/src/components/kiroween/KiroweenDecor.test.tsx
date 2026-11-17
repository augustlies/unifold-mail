// @vitest-environment jsdom
// @ts-expect-error node builtins are available in vitest
import fs from 'node:fs'
// @ts-expect-error node builtins are available in vitest
import path from 'node:path'
// @ts-expect-error node builtins are available in vitest
import { fileURLToPath } from 'node:url'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { KiroweenBackdrop, KiroweenSidebarDecor } from './KiroweenAtmosphere'
import { KiroweenHeaderDecor, KiroweenLoginScene } from './KiroweenDecor'
import { KiroweenEmptyArt } from './KiroweenEmptyArt'
import { KiroweenGraveyard } from './KiroweenNightArt'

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
      <KiroweenBackdrop />
      <KiroweenSidebarDecor />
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
    for (const id of ['kiroween-header-decor', 'kiroween-login-scene', 'kiroween-backdrop', 'kiroween-sidebar-decor']) {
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
    // KW-03：外壳夜空在所有外壳内容之下（负层级，靠根节点 isolation），侧栏装饰占品牌行右侧留白。
    expect(screen.getByTestId('kiroween-backdrop').className).toMatch(/\bfixed\b.*-z-10/)
    expect(screen.getByTestId('kiroween-sidebar-decor').className).toContain('ml-auto')
  })

  it('KW-03 空状态插画三种都 aria-hidden、不可聚焦', () => {
    for (const kind of ['inbox', 'search', 'approvals'] as const) {
      const { container, unmount } = render(<KiroweenEmptyArt kind={kind} />)
      const node = screen.getByTestId(`kiroween-empty-${kind}`)
      expect(node.getAttribute('aria-hidden')).toBe('true')
      expect(container.querySelectorAll('svg').length).toBeGreaterThan(0)
      expect(container.querySelectorAll('button, a, input, [tabindex]').length).toBe(0)
      unmount()
    }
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
    for (const file of ['KiroweenArt.tsx', 'KiroweenDecor.tsx', 'KiroweenNightArt.tsx', 'KiroweenAtmosphere.tsx', 'KiroweenEmptyArt.tsx', 'KiroweenReaderPlaceholder.tsx']) {
      const source = fs.readFileSync(path.join(HERE, file), 'utf8')
      expect(source, file).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(/)
    }
    expect(fs.readFileSync(path.join(HERE, 'KiroweenArt.tsx'), 'utf8')).toContain('hsl(var(--kw-')
  })

  it('KW-04 登录墓园：高的剪影都在左右两侧（viewBox x < 100 或 > 300），中间只有压低的坡地', () => {
    const { container } = render(<KiroweenGraveyard />)
    const hill = container.querySelector('path.kw-hill')
    expect(hill).not.toBeNull()
    const starts = [...container.querySelectorAll('path:not(.kw-hill)')].map((p) => Number(/^M([\d.]+)/.exec(p.getAttribute('d') ?? '')?.[1]))
    expect(starts.length).toBeGreaterThan(4)
    for (const x of starts) expect(x < 100 || x > 300, `x=${x}`).toBe(true)
  })

  it('KW-04 外壳夜空不再放会被视口角裁掉的大月亮', () => {
    document.documentElement.setAttribute('data-theme', 'kiroween')
    render(<KiroweenBackdrop />)
    expect(screen.getByTestId('kiroween-backdrop').querySelector('svg circle, .kw-moon-glow')).toBeNull()
  })
})
