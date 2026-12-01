// @vitest-environment jsdom
// 液态玻璃皮肤令牌守卫（GL-01）：浅色/深色两套都按 WCAG 相对亮度实算 AA 对比度（阈值同 kiroweenContrast），
// 半透明面（弹层 --glass-bg、外壳玻璃 --gl-chrome-fill）按它压在最不利实色上的合成色算；
// 并检查只做变量覆盖、覆盖齐全、语义色可区分、回落与减少动效齐全。
// @ts-expect-error node builtins are available in vitest
import fs from 'node:fs'
// @ts-expect-error node builtins are available in vitest
import path from 'node:path'
// @ts-expect-error node builtins are available in vitest
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const css = fs.readFileSync(path.join(HERE, 'glass.css'), 'utf8')
const porcelain = fs.readFileSync(path.join(HERE, 'porcelain.css'), 'utf8')
const kiroween = fs.readFileSync(path.join(HERE, 'kiroween.css'), 'utf8')

type Rgb = [number, number, number]

function block(source: string, selector: string): string {
  const start = source.indexOf(selector)
  expect(start, `缺少选择器 ${selector}`).toBeGreaterThanOrEqual(0)
  const open = source.indexOf('{', start)
  return source.slice(open + 1, source.indexOf('}', open))
}

function vars(source: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const m of source.matchAll(/--([\w-]+):\s*([^;]+);/g)) out[m[1] ?? ''] = (m[2] ?? '').trim()
  return out
}

/** 顶格 at 规则的整段（到顶格的 `}` 为止，含嵌套规则）。 */
function atRule(source: string, selector: string): string {
  const start = source.indexOf(selector)
  expect(start, `缺少 ${selector}`).toBeGreaterThanOrEqual(0)
  return source.slice(start, source.indexOf('\n}', start))
}

const HSL_RE = /^([\d.]+)\s+([\d.]+)%\s+([\d.]+)%$/

function hsl(value: string | undefined): [number, number, number] {
  const m = HSL_RE.exec(value ?? '')
  expect(m, `不是 HSL 令牌：${value ?? '(缺失)'}`).not.toBeNull()
  return [Number(m?.[1]), Number(m?.[2]), Number(m?.[3])]
}

/** HSL → 0-255 RGB（与浏览器渲染一样取整）。 */
function toRgb(value: string | undefined): Rgb {
  const [h, s, l] = hsl(value)
  const sat = s / 100
  const light = l / 100
  const channel = (n: number) => {
    const k = (n + (h / 360) * 12) % 12
    const a = sat * Math.min(light, 1 - light)
    return Math.round(255 * (light - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))))
  }
  return [channel(0), channel(8), channel(4)]
}

/** `rgba(r, g, b, a)` → [rgb, alpha]。 */
function rgba(value: string | undefined): [Rgb, number] {
  const m = /^rgba\((\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)$/.exec(value ?? '')
  expect(m, `不是 rgba：${value ?? '(缺失)'}`).not.toBeNull()
  return [[Number(m?.[1]), Number(m?.[2]), Number(m?.[3])], Number(m?.[4])]
}

/** 半透明色压在实色上的合成色（普通 alpha 合成，取整）。 */
function over([fg, alpha]: [Rgb, number], bg: Rgb): Rgb {
  return fg.map((c, i) => Math.round(alpha * c + (1 - alpha) * (bg[i] ?? 0))) as Rgb
}

function luminance(rgb: Rgb): number {
  const [r, g, b] = rgb.map((v) => {
    const c = v / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0)
}

function ratio(a: Rgb, b: Rgb): number {
  const [l1, l2] = [luminance(a), luminance(b)]
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
}

const contrast = (fg: string | undefined, bg: string | undefined) => ratio(toRgb(fg), toRgb(bg))

function hueDistance(a: string | undefined, b: string | undefined): number {
  const d = Math.abs(hsl(a)[0] - hsl(b)[0]) % 360
  return Math.min(d, 360 - d)
}

const LIGHT_SELECTOR = ':root[data-theme="glass"]:not(.dark) {'
const DARK_SELECTOR = ':root.dark[data-theme="glass"] {'
const VARIANTS: Record<string, { tokens: Record<string, string>; base: Record<string, string> }> = {
  light: { tokens: vars(block(css, LIGHT_SELECTOR)), base: vars(block(porcelain, ':root, :root.theme-cream {')) },
  dark: { tokens: vars(block(css, DARK_SELECTOR)), base: vars(block(porcelain, ':root.dark {')) },
}

/** 正文可能落在的全部实色表面。 */
const SURFACES = ['background', 'card', 'muted', 'selected', 'porcelain-raised', 'sidebar', 'porcelain-reading', 'popover']
const TEXT_TIERS = ['foreground', 'muted-foreground', 'faint', 'accent']
const TEXT_PAIRS: Array<[string, string]> = [
  ...TEXT_TIERS.flatMap((fg) => SURFACES.map((bg): [string, string] => [fg, bg])),
  ['card-foreground', 'card'],
  ['sidebar-foreground', 'sidebar'],
  ['popover-foreground', 'popover'],
  ['secondary-foreground', 'secondary'],
  ['foreground', 'accent-soft'],
  ['primary-foreground', 'primary'],
  ['primary-foreground', 'primary-hover'],
  ['primary-foreground', 'primary-active'],
  ['primary-disabled-foreground', 'primary-disabled'],
  ['accent-foreground', 'accent'],
  ['destructive-foreground', 'destructive'],
  ...['destructive', 'warning', 'success'].flatMap((tone): Array<[string, string]> => [
    [tone, `${tone}-soft`], [tone, 'card'], [tone, 'background'], [tone, 'porcelain-raised'],
  ]),
]
const UI_PAIRS: Array<[string, string]> = ['input', 'ring'].flatMap((fg) =>
  ['background', 'card', 'porcelain-reading', 'porcelain-raised'].map((bg): [string, string] => [fg, bg]))

/** 环境背景色场的实色档：画布本身 + 两团光晕在峰值不透明度时压在画布上的颜色（最深/最亮处）。 */
function ambientStops(tokens: Record<string, string>): Rgb[] {
  const base = toRgb(tokens.background)
  return [base, ...['a', 'b'].map((k) =>
    over([toRgb(tokens[`gl-ambient-${k}`]), Number(tokens[`gl-ambient-${k}-alpha`])], base))]
}

/** 页面实色表面（弹层与手机底栏下面滚动的是这些）。 */
const PAGE_SURFACES = ['background', 'card', 'muted', 'selected', 'porcelain-raised', 'porcelain-reading', 'popover']

/** 一种半透明面在所有可能背景上的最低文字对比度。 */
function worstOnTranslucent(tokens: Record<string, string>, fill: string, behind: Rgb[]) {
  let worst = { value: Infinity, fg: '', bg: [0, 0, 0] as Rgb }
  for (const bg of behind) {
    const surface = over(rgba(tokens[fill]), bg)
    for (const fg of TEXT_TIERS) {
      const value = ratio(toRgb(tokens[fg]), surface)
      if (value < worst.value) worst = { value, fg, bg }
    }
  }
  return worst
}

describe.each(Object.entries(VARIANTS))('液态玻璃 %s', (_name, { tokens, base }) => {
  it.each(TEXT_PAIRS)('文字 %s 在 %s 上 ≥ 4.5:1', (fg, bg) => {
    expect(contrast(tokens[fg], tokens[bg])).toBeGreaterThanOrEqual(4.5)
  })

  it.each(UI_PAIRS)('控件 %s 在 %s 上 ≥ 3:1', (fg, bg) => {
    expect(contrast(tokens[fg], tokens[bg])).toBeGreaterThanOrEqual(3)
  })

  it('外壳玻璃 --gl-chrome-fill 压在环境色场与页面实底的最不利处，文字仍 ≥ 4.5:1', () => {
    const behind = [...ambientStops(tokens), ...PAGE_SURFACES.map((name) => toRgb(tokens[name]))]
    const worst = worstOnTranslucent(tokens, 'gl-chrome-fill', behind)
    expect(worst.value, `${worst.fg} 压在 rgb(${worst.bg.join(',')}) 上`).toBeGreaterThanOrEqual(4.5)
  })

  it('弹层磨砂 --glass-bg 压在环境色场与页面实底的最不利处，文字仍 ≥ 4.5:1', () => {
    const behind = [...ambientStops(tokens), ...PAGE_SURFACES.map((name) => toRgb(tokens[name]))]
    const worst = worstOnTranslucent(tokens, 'glass-bg', behind)
    expect(worst.value, `${worst.fg} 压在 rgb(${worst.bg.join(',')}) 上`).toBeGreaterThanOrEqual(4.5)
    // 弹层只许近不透明（可读性优先）。
    expect(rgba(tokens['glass-bg'])[1]).toBeGreaterThanOrEqual(0.85)
  })

  it('恒暗产品块的文字 ≥ 4.5:1', () => {
    const hex = (value: string | undefined): Rgb => {
      const m = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(value ?? '')
      expect(m, `不是 hex：${value ?? '(缺失)'}`).not.toBeNull()
      return [1, 2, 3].map((i) => parseInt(m?.[i] ?? '0', 16)) as Rgb
    }
    for (const fg of ['island-fg', 'island-soft']) {
      expect(ratio(hex(tokens[fg]), hex(tokens['island-bg'])), fg).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('语义色（可疑/提醒/正常）彼此与强调色色相相距 ≥ 20°', () => {
    const tones = ['destructive', 'warning', 'success', 'accent']
    for (const a of tones) {
      for (const b of tones) {
        if (a < b) expect(hueDistance(tokens[a], tokens[b]), `${a} / ${b}`).toBeGreaterThanOrEqual(20)
      }
    }
  })

  it('覆盖了白瓷同档位定义的每个 HSL 颜色令牌', () => {
    const missing = Object.entries(base)
      .filter(([, value]) => HSL_RE.test(value))
      .map(([name]) => name)
      .filter((name) => !tokens[name])
    expect(missing).toEqual([])
  })

  it('只覆盖 porcelain 已有变量，新增的只有皮肤专用 --gl-*', () => {
    const extra = Object.keys(tokens).filter((name) => !(name in base) && !name.startsWith('gl-'))
    expect(extra).toEqual([])
  })

  it('画布纹理不透明度 ≤ 0.03', () => {
    const opacity = Number(tokens['porcelain-grain-opacity'])
    expect(opacity).toBeGreaterThanOrEqual(0)
    expect(opacity).toBeLessThanOrEqual(0.03)
  })
})

describe('液态玻璃取自 Apple 设计语言', () => {
  const light = VARIANTS.light?.tokens ?? {}
  const dark = VARIANTS.dark?.tokens ?? {}

  it('浅色：Parchment 画布、#1d1d1f 墨字、Action Blue 主色与链接', () => {
    expect(toRgb(light.background)).toEqual([245, 245, 247])
    expect(toRgb(light.foreground)).toEqual([29, 29, 31])
    expect(toRgb(light.primary)).toEqual([0, 102, 204])
    expect(toRgb(light.accent)).toEqual([0, 102, 204])
  })

  it('深色：近黑画布与 tile、Sky Blue 链接', () => {
    expect(toRgb(dark.background)).toEqual([0, 0, 0])
    expect(toRgb(dark.card)).toEqual([29, 29, 31])
    expect(toRgb(dark.accent)).toEqual([41, 151, 255])
  })
})

describe('液态玻璃样式表的边界', () => {
  const stripped = css.replace(/\/\*[\s\S]*?\*\//g, '')

  it('除装饰类与 at 规则外的规则都挂在 data-theme="glass" 下', () => {
    for (const m of stripped.matchAll(/([^{}]+)\{[^{}]*\}/g)) {
      const selector = (m[1] ?? '').trim()
      if (/^(@keyframes|@media|@supports|\d+%|\.gl-)/.test(selector) || selector === '') continue
      expect(selector).toContain('[data-theme="glass"]')
    }
  })

  it('不打包字体、不引外部资源或图片', () => {
    expect(stripped).not.toMatch(/@font-face|url\(|https?:\/\//)
  })

  it('不支持 backdrop-filter 或要求减少透明度时，隐藏玻璃并回到实色底', () => {
    for (const selector of ['@supports not (backdrop-filter: blur(1px)) {', '@media (prefers-reduced-transparency: reduce) {']) {
      const body = atRule(stripped, selector)
      expect(body).toContain(':root[data-theme="glass"] .gl-layer { display: none; }')
      expect(body).toContain('--glass-bg: hsl(var(--popover));')
      for (const chrome of ['sidebar', 'header', 'login', 'tabbar']) {
        expect(body).toMatch(new RegExp(`\\[data-chrome="${chrome}"\\] \\{ background-color: hsl\\(var\\(--[\\w-]+\\)\\); \\}`))
      }
    }
  })

  it('动效只动 transform，减少动效时全部静止', () => {
    for (const m of stripped.matchAll(/@keyframes ([\w-]+) \{([\s\S]*?)\n\}/g)) {
      const props = [...(m[2] ?? '').matchAll(/([\w-]+):/g)].map((p) => p[1])
      expect(props.every((p) => p === 'transform' || p === 'opacity'), m[1]).toBe(true)
    }
    const animated = [...stripped.matchAll(/\.([\w-]+) \{ animation: gl-/g)].map((m) => m[1])
    expect(animated.length).toBeGreaterThan(0)
    const reduce = atRule(stripped, '@media (prefers-reduced-motion: reduce) {')
    for (const cls of animated) expect(reduce, cls).toContain(`.${cls} { animation: none; }`)
    expect(atRule(stripped, '@media (prefers-reduced-motion: no-preference) {')).toContain('animation: gl-drift')
  })

  it('邮件正文区保持实底，不在 glass.css 里给它加模糊', () => {
    expect(stripped).toContain(':root[data-theme="glass"] [data-surface="content"] { background-color: hsl(var(--background)); }')
    for (const m of stripped.matchAll(/([^{}]+)\{([^{}]*backdrop-filter:\s*blur[^{}]*)\}/g)) {
      expect((m[1] ?? '').trim()).toBe('.gl-layer-fallback')
    }
  })

  it('白瓷与 Kiroween 样式表里没有液态玻璃的任何规则', () => {
    for (const source of [porcelain, kiroween]) {
      expect(source).not.toMatch(/data-theme="glass"|\.gl-|--gl-|lg-glass/)
    }
  })
})
