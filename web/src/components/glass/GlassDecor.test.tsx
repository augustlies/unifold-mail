// @vitest-environment jsdom
// GL-01：液态玻璃装饰（Glisse 玻璃底层 + 环境背景）只在 <html data-theme="glass"> 时渲染；
// 白瓷与 Kiroween 下一个节点都不出，也不加载 glisse 懒加载模块。
// @ts-expect-error node builtins are available in vitest
import fs from 'node:fs'
// @ts-expect-error node builtins are available in vitest
import path from 'node:path'
// @ts-expect-error node builtins are available in vitest
import { fileURLToPath } from 'node:url'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { forwardRef, type HTMLAttributes } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { GlassBackdrop } from './GlassBackdrop'
import { GlassChrome, type GlassChromeShape } from './GlassChrome'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const loads = vi.hoisted(() => ({ count: 0 }))

// 测试里不跑 Glisse 的 WebGL 折射（jsdom 没有 canvas）：换成同形状的占位，并数懒加载模块被加载了几次。
vi.mock('./glisseMaterial', () => {
  loads.count += 1
  const Glass = forwardRef<HTMLDivElement, HTMLAttributes<HTMLDivElement> & { variant?: string }>(
    function Glass({ variant, className, ...props }, ref) {
      return <div ref={ref} data-testid="glisse-glass" data-variant={variant} className={`lg-glass ${className ?? ''}`} {...props} />
    },
  )
  return { default: Glass }
})

const SHAPES: GlassChromeShape[] = ['sidebar', 'header', 'tabbar', 'login']

function renderAll() {
  return render(
    <>
      {SHAPES.map((shape) => <GlassChrome key={shape} shape={shape} />)}
      <GlassBackdrop />
      <GlassBackdrop placement="login" />
    </>,
  )
}

afterEach(() => {
  cleanup()
  document.documentElement.removeAttribute('data-theme')
  document.documentElement.classList.remove('dark', 'light')
})

describe('液态玻璃装饰只在 glass 皮肤出现', () => {
  it('默认白瓷与 Kiroween 下一个都不渲染，也不加载 glisse', () => {
    const { container, unmount } = renderAll()
    expect(container.innerHTML).toBe('')
    unmount()
    document.documentElement.setAttribute('data-theme', 'kiroween')
    const kiroween = renderAll()
    expect(kiroween.container.innerHTML).toBe('')
    expect(loads.count).toBe(0)
  })

  it('glass 皮肤下每块 chrome 都有一层 aria-hidden、inert、不含可聚焦元素的 Glisse 玻璃', async () => {
    document.documentElement.setAttribute('data-theme', 'glass')
    renderAll()
    for (const shape of SHAPES) {
      const layer = screen.getByTestId(`glass-chrome-${shape}`)
      expect(layer.getAttribute('aria-hidden')).toBe('true')
      expect(layer.hasAttribute('inert')).toBe(true)
      expect(layer.className).toMatch(/\bgl-decor\b.*\bgl-layer\b/)
      expect(layer.getAttribute('data-glass-layer')).toBe(shape)
      expect(layer.querySelectorAll('button, a, input, select, textarea, [tabindex]').length).toBe(0)
    }
    await waitFor(() => expect(screen.getAllByTestId('glisse-glass')).toHaveLength(SHAPES.length))
    for (const glass of screen.getAllByTestId('glisse-glass')) {
      expect(glass.getAttribute('data-variant')).toBe('regular')
      expect(glass.className).toContain('gl-material')
    }
    expect(loads.count).toBe(1)
  })

  it('懒加载完成前先用同色 CSS 磨砂占位', () => {
    document.documentElement.setAttribute('data-theme', 'glass')
    const { container } = render(<GlassChrome shape="header" />)
    const layer = container.querySelector('[data-glass-layer="header"]')
    expect(layer?.querySelector('.gl-layer-fallback, [data-testid="glisse-glass"]')).not.toBeNull()
  })

  it('环境背景：外壳里 fixed -z-10，登录页 fixed z-0，都 aria-hidden 且没有图片', () => {
    document.documentElement.setAttribute('data-theme', 'glass')
    renderAll()
    const [shell, login] = screen.getAllByTestId('glass-backdrop')
    expect(shell?.className).toMatch(/\bfixed\b.*\binset-0\b.*-z-10/)
    expect(login?.className).toMatch(/\bfixed\b.*\binset-0\b.*\bz-0\b/)
    for (const node of [shell, login]) {
      expect(node?.getAttribute('aria-hidden')).toBe('true')
      expect(node?.className).toContain('gl-decor')
      expect(node?.querySelectorAll('img, svg image, video').length).toBe(0)
    }
  })

  it('Glisse 的深浅色属性跟着 <html>.dark 走（<html data-theme> 仍是皮肤名）', async () => {
    document.documentElement.setAttribute('data-theme', 'glass')
    render(<GlassChrome shape="sidebar" />)
    const layer = () => screen.getByTestId('glass-chrome-sidebar')
    expect(layer().getAttribute('data-theme')).toBe('light')
    act(() => document.documentElement.classList.add('dark'))
    await waitFor(() => expect(layer().getAttribute('data-theme')).toBe('dark'))
    act(() => document.documentElement.classList.remove('dark'))
    await waitFor(() => expect(layer().getAttribute('data-theme')).toBe('light'))
    expect(document.documentElement.getAttribute('data-theme')).toBe('glass')
  })

  it('跟着皮肤切换出现与消失', async () => {
    renderAll()
    expect(screen.queryByTestId('glass-backdrop')).toBeNull()
    act(() => document.documentElement.setAttribute('data-theme', 'glass'))
    await waitFor(() => expect(screen.getAllByTestId('glass-backdrop')).toHaveLength(2))
    act(() => document.documentElement.setAttribute('data-theme', 'kiroween'))
    await waitFor(() => expect(screen.queryByTestId('glass-backdrop')).toBeNull())
    expect(screen.queryByTestId('glass-chrome-header')).toBeNull()
  })
})

describe('glisse 只经懒加载进来', () => {
  const SRC = path.resolve(HERE, '../..')
  const files = (dir: string, out: string[] = []): string[] => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) files(full, out)
      else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) out.push(full)
    }
    return out
  }

  it('只有 glisseMaterial.ts 静态引用 glisse，且它只被 React.lazy 动态 import', () => {
    const sources = files(SRC).map((file) => ({ file: path.relative(SRC, file), text: fs.readFileSync(file, 'utf8') }))
    const importsGlisse = sources.filter(({ text }) => /from ['"]glisse['"]|import\(['"]glisse['"]\)/.test(text)).map(({ file }) => file)
    expect(importsGlisse).toEqual([path.join('components', 'glass', 'glisseMaterial.ts')])
    const refs = sources.filter(({ text }) => text.includes('glisseMaterial')).map(({ file }) => file)
    expect(refs.sort()).toEqual([path.join('components', 'glass', 'GlassChrome.tsx'), path.join('components', 'glass', 'glisseMaterial.ts')].sort())
    const chrome = sources.find(({ file }) => file.endsWith('GlassChrome.tsx'))?.text ?? ''
    expect(chrome).toContain("lazy(() => import('./glisseMaterial'))")
    expect(chrome).not.toMatch(/from ['"]\.\/glisseMaterial['"]/)
  })

  it('不用 Glisse 的控件替换 shadcn（只取 Glass 材质）', () => {
    const material = fs.readFileSync(path.join(HERE, 'glisseMaterial.ts'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
    expect(material.trim()).toBe("export { Glass as default } from 'glisse'")
  })
})
