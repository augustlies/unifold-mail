// ST-02：皮肤与亮暗分段控件的选中态。深色下凸起瓷片与槽底亮度几乎相同（≈1.05:1），
// 选中态靠 `ring-accent` 内描边 + `text-accent`；这里按令牌实算四种「皮肤 × 亮暗」组合都 ≥ 3:1（WCAG 1.4.11）。
// @ts-expect-error node builtins are available in vitest
import fs from 'node:fs'
// @ts-expect-error node builtins are available in vitest
import path from 'node:path'
// @ts-expect-error node builtins are available in vitest
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const read = (...parts: string[]) => fs.readFileSync(path.join(HERE, ...parts), 'utf8')
const porcelain = read('porcelain.css')
const kiroween = read('kiroween.css')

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

function luminance(value: string | undefined): number {
  const m = /^([\d.]+)\s+([\d.]+)%\s+([\d.]+)%$/.exec(value ?? '')
  expect(m, `不是 HSL 令牌：${value ?? '(缺失)'}`).not.toBeNull()
  const [h, s, l] = [Number(m?.[1]), Number(m?.[2]) / 100, Number(m?.[3]) / 100]
  const channel = (n: number) => {
    const k = (n + (h / 360) * 12) % 12
    const a = s * Math.min(l, 1 - l)
    const c = Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))) / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * channel(0) + 0.7152 * channel(8) + 0.0722 * channel(4)
}

function contrast(a: string | undefined, b: string | undefined): number {
  const [x, y] = [luminance(a), luminance(b)]
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}

const porcelainLight = vars(block(porcelain, ':root, :root.theme-cream {'))
const porcelainDark = { ...porcelainLight, ...vars(block(porcelain, ':root.dark {')) }
const COMBOS: Record<string, Record<string, string>> = {
  'porcelain light': porcelainLight,
  'porcelain dark': porcelainDark,
  'kiroween light': { ...porcelainLight, ...vars(block(kiroween, ':root[data-theme="kiroween"]:not(.dark) {')) },
  'kiroween dark': { ...porcelainDark, ...vars(block(kiroween, ':root.dark[data-theme="kiroween"] {')) },
}

describe.each(Object.entries(COMBOS))('分段控件选中态（%s）', (_name, tokens) => {
  it('选中描边 accent 对槽底 muted ≥ 3:1', () => {
    expect(contrast(tokens.accent, tokens.muted)).toBeGreaterThanOrEqual(3)
  })
  it('选中描边 accent 对选中瓷片 porcelain-raised ≥ 3:1', () => {
    expect(contrast(tokens.accent, tokens['porcelain-raised'])).toBeGreaterThanOrEqual(3)
  })
  it('选中文字 accent 在选中瓷片上 ≥ 4.5:1', () => {
    expect(contrast(tokens.accent, tokens['porcelain-raised'])).toBeGreaterThanOrEqual(4.5)
  })
})

describe('分段控件真的用了这组令牌', () => {
  it.each(['ThemePicker.tsx', 'SkinPicker.tsx'])('%s 的选中瓷片带 ring-accent，选中文字为 text-accent', (file) => {
    const source = read('..', 'components', file)
    expect(source).toContain('bg-porcelain-raised shadow-porcelain-btn ring-2 ring-inset ring-accent')
    expect(source).toContain("active ? 'font-semibold text-accent'")
  })
})
