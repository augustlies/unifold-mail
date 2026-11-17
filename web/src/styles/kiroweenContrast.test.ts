// @vitest-environment jsdom
// Kiroween 皮肤令牌守卫（KW-01）：浅色/深色两套都按 WCAG 相对亮度实算 AA 对比度，
// 并检查只做变量覆盖、覆盖齐全、语义色可区分、字体自托管且只给大标题。
// 由 .kiro/hooks/theme-contrast-check.kiro.hook 在改样式后触发。
// @ts-expect-error node builtins are available in vitest
import fs from 'node:fs'
// @ts-expect-error node builtins are available in vitest
import path from 'node:path'
// @ts-expect-error node builtins are available in vitest
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const css = fs.readFileSync(path.join(HERE, 'kiroween.css'), 'utf8')
const porcelain = fs.readFileSync(path.join(HERE, 'porcelain.css'), 'utf8')

type Hsl = [number, number, number]
type Rgb = [number, number, number]

/** 取选择器后面第一个声明块（只用于本文件断言）。 */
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

const HSL_RE = /^([\d.]+)\s+([\d.]+)%\s+([\d.]+)%$/

function hsl(value: string | undefined): Hsl {
  const m = HSL_RE.exec(value ?? '')
  expect(m, `不是 HSL 令牌：${value ?? '(缺失)'}`).not.toBeNull()
  return [Number(m?.[1]), Number(m?.[2]), Number(m?.[3])]
}

/** HSL → 0-255 RGB（与浏览器渲染一样取整）。 */
function toRgb([h, s, l]: Hsl): Rgb {
  const sat = s / 100
  const light = l / 100
  const channel = (n: number) => {
    const k = (n + (h / 360) * 12) % 12
    const a = sat * Math.min(light, 1 - light)
    return Math.round(255 * (light - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))))
  }
  return [channel(0), channel(8), channel(4)]
}

/** WCAG 2.x 相对亮度。 */
function luminance(rgb: Rgb): number {
  const [r, g, b] = rgb.map((v) => {
    const c = v / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0)
}

function contrast(fg: string | undefined, bg: string | undefined): number {
  const [l1, l2] = [luminance(toRgb(hsl(fg))), luminance(toRgb(hsl(bg)))]
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
}

function hueDistance(a: string | undefined, b: string | undefined): number {
  const d = Math.abs(hsl(a)[0] - hsl(b)[0]) % 360
  return Math.min(d, 360 - d)
}

const LIGHT_SELECTOR = ':root[data-theme="kiroween"]:not(.dark) {'
const DARK_SELECTOR = ':root.dark[data-theme="kiroween"] {'
const VARIANTS: Record<string, { tokens: Record<string, string>; base: Record<string, string> }> = {
  light: { tokens: vars(block(css, LIGHT_SELECTOR)), base: vars(block(porcelain, ':root, :root.theme-cream {')) },
  dark: { tokens: vars(block(css, DARK_SELECTOR)), base: vars(block(porcelain, ':root.dark {')) },
}

/** 正文可能落在的全部表面。 */
const SURFACES = ['background', 'card', 'muted', 'selected', 'porcelain-raised', 'sidebar', 'porcelain-reading', 'popover']
const TEXT_PAIRS: Array<[string, string]> = [
  ...['foreground', 'muted-foreground', 'faint', 'accent'].flatMap((fg) =>
    SURFACES.map((bg): [string, string] => [fg, bg])),
  ['card-foreground', 'card'],
  ['sidebar-foreground', 'sidebar'],
  ['popover-foreground', 'popover'],
  ['secondary-foreground', 'secondary'],
  ['foreground', 'accent-soft'],
  // KW-02：「我的邮箱」首字母头像的字母（--foreground）落在皮肤专用圆底 --kw-avatar 上。
  ['foreground', 'kw-avatar'],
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
/** 非文字：输入框边界与焦点环 ≥ 3:1（WCAG 1.4.11）。 */
const UI_PAIRS: Array<[string, string]> = ['input', 'ring'].flatMap((fg) =>
  ['background', 'card', 'porcelain-reading', 'porcelain-raised'].map((bg): [string, string] => [fg, bg]))

/** KW-02：装饰剪影是非文字图形，对画布与卡片（顶部栏底）≥ 3:1 才看得出。幽灵靠描边成形，所以查描边。 */
const DECOR_PAIRS: Array<[string, string]> = ['kw-bat', 'kw-web', 'kw-ghost-outline'].flatMap((fg) =>
  ['background', 'card'].map((bg): [string, string] => [fg, bg])).concat(
  // KW-03：月亮描边与墓园/墓碑剪影落在画布、卡片、空状态底、侧栏与凸起瓷面上。
  ['kw-moon-edge', 'kw-grave'].flatMap((fg) =>
    ['background', 'card', 'muted', 'sidebar', 'porcelain-raised'].map((bg): [string, string] => [fg, bg])))

describe.each(Object.entries(VARIANTS))('Kiroween %s', (_name, { tokens, base }) => {
  it.each(TEXT_PAIRS)('文字 %s 在 %s 上 ≥ 4.5:1', (fg, bg) => {
    expect(contrast(tokens[fg], tokens[bg])).toBeGreaterThanOrEqual(4.5)
  })

  it.each(UI_PAIRS)('控件 %s 在 %s 上 ≥ 3:1', (fg, bg) => {
    expect(contrast(tokens[fg], tokens[bg])).toBeGreaterThanOrEqual(3)
  })

  it.each(DECOR_PAIRS)('装饰 %s 在 %s 上 ≥ 3:1', (fg, bg) => {
    expect(contrast(tokens[fg], tokens[bg])).toBeGreaterThanOrEqual(3)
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

  it('画布纹理不透明度 ≤ 0.03', () => {
    const opacity = Number(tokens['porcelain-grain-opacity'])
    expect(opacity).toBeGreaterThan(0)
    expect(opacity).toBeLessThanOrEqual(0.03)
  })
})

describe('Kiroween 皮肤只是变量覆盖', () => {
  it('深色是墓园紫黑 + 南瓜橙，浅色是骨白羊皮纸 + 焦橙', () => {
    const dark = VARIANTS.dark?.tokens ?? {}
    const light = VARIANTS.light?.tokens ?? {}
    expect(hsl(dark.background)[0]).toBeGreaterThan(250)
    expect(hsl(dark.background)[2]).toBeLessThan(15)
    expect(hsl(dark.primary)[0]).toBeGreaterThanOrEqual(20)
    expect(hsl(dark.primary)[0]).toBeLessThanOrEqual(32)
    expect(hsl(light.background)[2]).toBeGreaterThan(85)
    expect(hsl(light.primary)[0]).toBeGreaterThanOrEqual(15)
    expect(hsl(light.primary)[0]).toBeLessThanOrEqual(32)
  })

  it('除字体与装饰外的规则都挂在 data-theme="kiroween" 下', () => {
    for (const m of css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{[^{}]*\}/g)) {
      const selector = (m[1] ?? '').trim()
      if (/^(@font-face|@keyframes|@media|\d+%|\.kw-)/.test(selector) || selector === '') continue
      expect(selector).toContain('[data-theme="kiroween"]')
    }
  })

  it('首字母头像在皮肤下只换自己的 --logo-tile，服务商图标的浅色圆底不变', () => {
    expect(block(css, ':root[data-theme="kiroween"] [data-avatar="initial"] {').trim()).toBe('--logo-tile: var(--kw-avatar);')
    // 深色皮肤的头像底必须是深色表面（亮度 < 35%），否则浅色字母又会看不见。
    expect(hsl(VARIANTS.dark?.tokens['kw-avatar'])[2]).toBeLessThan(35)
  })

  it('白瓷样式表里没有 Kiroween 的任何规则', () => {
    expect(porcelain).not.toMatch(/kiroween|Creepster/i)
  })
})

describe('Kiroween 字体', () => {
  const face = block(css, '@font-face {')

  it('Creepster 自托管 WOFF2，font-display: swap，不用任何 CDN', () => {
    expect(face).toContain("url('/fonts/kiroween/Creepster-Regular.woff2') format('woff2')")
    expect(face).toContain('font-display: swap')
    expect(css).not.toMatch(/fonts\.googleapis|fonts\.gstatic|https?:\/\//)
    const fontDir = path.resolve(HERE, '../../public/fonts/kiroween')
    expect(fs.existsSync(path.join(fontDir, 'Creepster-Regular.woff2'))).toBe(true)
    expect(fs.readFileSync(path.join(fontDir, 'OFL.txt'), 'utf8')).toContain('SIL OPEN FONT LICENSE Version 1.1')
  })

  it('只给页面大标题（h1.font-serif），后面接原衬线标题栈', () => {
    const uses = [...css.matchAll(/([^{}]+)\{([^{}]*'Creepster'[^{}]*)\}/g)]
      .map((m) => (m[1] ?? '').replace(/\/\*[\s\S]*?\*\//g, '').trim())
      .filter((selector) => !selector.startsWith('@font-face'))
    expect(uses).toEqual([':root[data-theme="kiroween"][data-theme] h1.font-serif'])
    const rule = block(css, ':root[data-theme="kiroween"][data-theme] h1.font-serif {')
    expect(rule).toMatch(/font-family: 'Creepster', "Noto Serif SC", "Noto Serif CJK SC"/)
  })

  it('装饰动效只在允许动效时生效，减少动效时关掉', () => {
    expect(block(css, '@media (prefers-reduced-motion: reduce) {')).toContain('animation: none')
    expect(block(css, '.kw-decor {')).toContain('pointer-events: none')
  })

  it('KW-03 新动效全部在减少动效时关掉，且只动 transform / opacity', () => {
    const reduce = block(css, '@media (prefers-reduced-motion: reduce) {')
    for (const cls of ['.kw-float', '.kw-flutter', '.kw-dangle', '.kw-dangle-thread', '.kw-drift', '.kw-fog-a', '.kw-fog-b']) {
      expect(reduce, cls).toContain(cls)
    }
    for (const m of css.matchAll(/@keyframes ([\w-]+) \{([\s\S]*?)\n\}/g)) {
      const props = [...(m[2] ?? '').matchAll(/([\w-]+):/g)].map((p) => p[1])
      expect(props.every((p) => p === 'transform' || p === 'opacity'), m[1]).toBe(true)
    }
    expect(css).not.toMatch(/feTurbulence|url\((?!"data:image\/svg\+xml;base64,|'\/fonts\/kiroween\/)/)
  })

  it('KW-03 指针：文字输入保持 text，自定义指针都有系统指针兜底，禁用控件不覆盖', () => {
    expect(css).toMatch(/:is\(textarea, \[contenteditable\][^{]*\{\s*cursor: text;/)
    const cursors = [...css.matchAll(/cursor: url\([^)]*\) \d+ \d+, (\w+);/g)].map((m) => m[1])
    expect(cursors).toEqual(['auto', 'pointer'])
    for (const m of css.matchAll(/([^{}]+)\{\s*cursor: url/g)) {
      if (!(m[1] ?? '').includes(' body')) expect(m[1]).toContain(':not(:disabled')
    }
  })

  it('KW-04 登录墓园坡地只在浅色皮肤下调淡', () => {
    expect(block(css, ':root[data-theme="kiroween"]:not(.dark) .kw-hill {').trim()).toMatch(/^opacity: 0\.\d+;$/)
  })

  it('KW-03 按钮微光保留原有阴影与焦点环，并带下偏移与模糊', () => {
    const glow = block(css, '[data-slot="button"]:not([data-variant="link"]):not(:disabled):is(:hover, :focus-visible) {')
    expect(glow).toContain('var(--tw-ring-shadow, 0 0 #0000)')
    expect(glow).toContain('var(--tw-shadow, 0 0 #0000)')
    expect(glow).toMatch(/0 4px 14px -3px hsl\(var\(--kw-glow\)/)
  })

  it('KW-03 未读南瓜只用 transform 放大，不改尺寸与位置', () => {
    const dot = block(css, ':root[data-theme="kiroween"] [data-dot="unread"] {')
    expect(dot).toContain('transform: scale(')
    expect(dot).not.toMatch(/\b(width|height|margin|top|left|position):/)
    expect(dot).toContain('hsl(var(--accent))')
    // KW-04：6px 圆点放大到约 14px（12–16px），脸才认得出，又不压到发件人文字（离 32px 内距还有 12px）。
    const scale = Number(/transform: scale\(([\d.]+)\)/.exec(dot)?.[1])
    expect(6 * scale).toBeGreaterThanOrEqual(12)
    expect(6 * scale).toBeLessThanOrEqual(16)
  })
})
