// @vitest-environment jsdom
// 白瓷 / 墨釉令牌守卫（M8-P00）：核心变量齐全、画布纹理不透明度 ≤ 0.03、关键前景背景对比度 ≥ 4.5:1。
// @ts-expect-error node builtins are available in vitest
import fs from 'node:fs'
// @ts-expect-error node builtins are available in vitest
import path from 'node:path'
// @ts-expect-error node builtins are available in vitest
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const css = fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), './porcelain.css'), 'utf8')

type Rgb = [number, number, number]
type Hsl = [number, number, number]
function block(selector: string): string {
  const start = css.indexOf(selector)
  expect(start, selector).toBeGreaterThanOrEqual(0)
  const open = css.indexOf('{', start)
  const close = css.indexOf('}', open)
  return css.slice(open + 1, close)
}
function vars(src: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const m of src.matchAll(/--([\w-]+):\s*([^;]+);/g)) out[m[1] ?? ''] = (m[2] ?? '').trim()
  return out
}
function hsl(value: string | undefined): Hsl {
  const m = /^([\d.]+)\s+([\d.]+)%\s+([\d.]+)%$/.exec(value ?? '')
  expect(m, `不是 HSL 令牌：${value ?? '(缺失)'}`).not.toBeNull()
  return [Number(m?.[1]), Number(m?.[2]), Number(m?.[3])]
}
function toRgb([h, s, l]: Hsl): Rgb {
  const hue = h / 360
  const sat = s / 100
  const light = l / 100
  const channel = (n: number) => {
    const k = (n + hue * 12) % 12
    const a = sat * Math.min(light, 1 - light)
    return light - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))
  }
  return [channel(0), channel(8), channel(4)]
}
function luminance(rgb: Rgb): number {
  const [r, g, b] = rgb.map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0)
}
function contrast(a: string | undefined, b: string | undefined): number {
  const [l1, l2] = [luminance(toRgb(hsl(a))), luminance(toRgb(hsl(b)))]
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
}

const THEMES = {
  porcelain: vars(block(':root, :root.theme-cream {')),
  ink: vars(block(':root.dark {')),
}
const CORE = [
  'background', 'foreground', 'card', 'porcelain-raised', 'porcelain-reading', 'porcelain-rim',
  'muted-foreground', 'faint', 'selected', 'border', 'input', 'primary', 'primary-foreground',
  'primary-hover', 'accent', 'accent-soft', 'ring', 'destructive', 'warning', 'success',
  'glass-bg', 'glass-border', 'porcelain-grain-opacity',
]
const PAIRS: Array<[string, string]> = [
  ['foreground', 'porcelain-reading'],
  ['foreground', 'card'],
  ['foreground', 'porcelain-raised'],
  ['foreground', 'selected'],
  ['muted-foreground', 'porcelain-reading'],
  ['muted-foreground', 'card'],
  ['muted-foreground', 'selected'],
  ['faint', 'card'],
  ['faint', 'background'],
  ['faint', 'porcelain-reading'],
  ['primary-foreground', 'primary'],
  ['primary-foreground', 'primary-hover'],
  ['accent', 'porcelain-reading'],
  ['accent', 'card'],
]

describe.each(Object.entries(THEMES))('%s 主题令牌', (_name, theme) => {
  it('核心变量齐全', () => {
    for (const name of CORE) expect(theme[name], name).toBeTruthy()
  })
  it('画布纹理不透明度 ≤ 0.03', () => {
    const opacity = Number(theme['porcelain-grain-opacity'])
    expect(opacity).toBeGreaterThan(0)
    expect(opacity).toBeLessThanOrEqual(0.03)
  })
  it.each(PAIRS)('%s 在 %s 上对比度 ≥ 4.5:1', (fg, bg) => {
    expect(contrast(theme[fg], theme[bg])).toBeGreaterThanOrEqual(4.5)
  })
})

describe('画布纹理与工具类', () => {
  it('body::before 用令牌控制不透明度且不拦截点击', () => {
    const rule = /body::before\s*\{([\s\S]*?)\}/.exec(css)?.[1] ?? ''
    expect(rule).toContain('opacity: var(--porcelain-grain-opacity)')
    expect(rule).toContain('pointer-events: none')
    expect(rule).toContain('background-image: url("data:image/svg+xml')
  })
  it('白瓷工具类齐全', () => {
    for (const name of ['porcelain-slab', 'porcelain-tile', 'porcelain-tile-raised', 'porcelain-glass']) {
      expect(css).toContain(`.${name}`)
    }
  })
  it('旧 cream 存储值归入白瓷', () => {
    expect(css).toContain(':root, :root.theme-cream {')
  })
})
