// @vitest-environment jsdom
// 白瓷改版联合验收守卫（M8-P19）：核心前景/背景对比度、画布纹理强度、列表行零毛玻璃、
// 旧桥接类名残留、单文件行数上限。任何一条回退都会在 CI 里立刻变红。
// @ts-expect-error node builtins are available in vitest
import fs from 'node:fs'
// @ts-expect-error node builtins are available in vitest
import path from 'node:path'
// @ts-expect-error node builtins are available in vitest
import { fileURLToPath } from 'node:url'
import type { Account, MessageSummary } from '@unifold/shared'
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { MessageRow } from '../components/MessageRow'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const WEB_SRC = path.resolve(HERE, '..')
const css = fs.readFileSync(path.join(HERE, 'porcelain.css'), 'utf8')

type Hsl = [number, number, number]

/** 取一段选择器对应的声明块（只用于本文件断言，故不抽公共模块）。 */
function block(selector: string): string {
  const start = css.indexOf(selector)
  expect(start, `缺少选择器 ${selector}`).toBeGreaterThanOrEqual(0)
  const open = css.indexOf('{', start)
  return css.slice(open + 1, css.indexOf('}', open))
}

function vars(source: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const m of source.matchAll(/--([\w-]+):\s*([^;]+);/g)) out[m[1] ?? ''] = (m[2] ?? '').trim()
  return out
}

function hsl(value: string | undefined): Hsl {
  const m = /^([\d.]+)\s+([\d.]+)%\s+([\d.]+)%$/.exec(value ?? '')
  expect(m, `不是 HSL 令牌：${value ?? '(缺失)'}`).not.toBeNull()
  return [Number(m?.[1]), Number(m?.[2]), Number(m?.[3])]
}

/** HSL → 0-255 RGB，与浏览器渲染的取整方式一致（避免对比度算偏）。 */
function toRgb([h, s, l]: Hsl): [number, number, number] {
  const hue = h / 360
  const sat = s / 100
  const light = l / 100
  const channel = (n: number) => {
    const k = (n + hue * 12) % 12
    const a = sat * Math.min(light, 1 - light)
    return Math.round(255 * (light - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))))
  }
  return [channel(0), channel(8), channel(4)]
}

function luminance(rgb: [number, number, number]): number {
  const [r, g, b] = rgb.map((v) => {
    const c = v / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0)
}

function contrast(fg: string | undefined, bg: string | undefined): number {
  const [l1, l2] = [luminance(toRgb(hsl(fg))), luminance(toRgb(hsl(bg)))]
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
}

const THEMES: Record<string, Record<string, string>> = {
  白瓷: vars(block(':root, :root.theme-cream {')),
  墨釉: vars(block(':root.dark {')),
}

/** 正文可能落在的全部瓷面。 */
const SURFACES = ['background', 'card', 'muted', 'selected', 'porcelain-raised', 'sidebar', 'porcelain-reading', 'popover']
/** 三级文字：正文 / 次要 / 最弱。 */
const TEXT_TIERS = ['foreground', 'muted-foreground', 'faint']
const PAIRS: Array<[string, string]> = [
  ...TEXT_TIERS.flatMap((fg) => SURFACES.map((bg): [string, string] => [fg, bg])),
  ['card-foreground', 'card'],
  ['sidebar-foreground', 'sidebar'],
  ['popover-foreground', 'popover'],
  ['primary-foreground', 'primary'],
  ['primary-foreground', 'primary-hover'],
  ['primary-foreground', 'primary-active'],
  ['primary-disabled-foreground', 'primary-disabled'],
  ['accent-foreground', 'accent'],
  ['secondary-foreground', 'secondary'],
  ['destructive-foreground', 'destructive'],
  ['warning', 'warning-soft'],
  ['success', 'success-soft'],
]

describe.each(Object.entries(THEMES))('%s 主题 AA 对比度', (_name, theme) => {
  it.each(PAIRS)('%s 在 %s 上 ≥ 4.5:1', (fg, bg) => {
    expect(contrast(theme[fg], theme[bg])).toBeGreaterThanOrEqual(4.5)
  })
})

describe('画布纹理强度', () => {
  it.each(Object.entries(THEMES))('%s 纹理不透明度 ≤ 0.03', (_name, theme) => {
    const opacity = Number(theme['porcelain-grain-opacity'])
    expect(opacity).toBeGreaterThan(0)
    expect(opacity).toBeLessThanOrEqual(0.03)
  })

  it('阅读瓷面是纯色，不叠纹理或图片', () => {
    for (const theme of Object.values(THEMES)) {
      expect(theme['porcelain-reading']).toMatch(/^[\d.]+\s+[\d.]+%\s+[\d.]+%$/)
    }
    for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (!(m[1] ?? '').includes('porcelain-reading')) continue
      expect(m[2] ?? '', m[1] ?? '').not.toMatch(/background-image|url\(/)
    }
  })
})

const ACCOUNT = { id: 'acc-1', email_address: 'me@example.com', display_name: 'Me', color: '#2f6fed' } as unknown as Account

function summary(index: number): MessageSummary {
  return {
    id: `msg-${index}`, account_id: 'acc-1', folder_id: 'fld-1', thread_id: `thr-${index}`,
    from_address: `sender${index}@example.com`, from_name: `发件人 ${index}`,
    subject: `第 ${index} 封邮件`, snippet: '一段摘要文本',
    ai_category: index % 2 === 0 ? 'important' : 'other',
    received_at: 1_700_000_000_000 - index * 60_000, sent_at: 1_700_000_000_000 - index * 60_000,
    is_read: index % 3 === 0, is_starred: index % 5 === 0, has_attachments: index % 7 === 0,
    thread_count: 1,
    locations: [{ account_id: 'acc-1', folder_id: 'fld-1', folder_role: 'inbox' }],
  } as unknown as MessageSummary
}

describe('列表行零毛玻璃', () => {
  afterEach(() => cleanup())

  it('渲染 100 行时类名与计算样式都没有 backdrop 滤镜', () => {
    const { container } = render(
      <ul>
        {Array.from({ length: 100 }, (_, index) => (
          <MessageRow
            key={index}
            message={summary(index)}
            accounts={[ACCOUNT]}
            active={index === 0}
            selected={index === 1}
            selectionActive
            onSelect={() => {}}
            onToggleSelect={() => {}}
            onOpenContextMenu={() => {}}
          />
        ))}
      </ul>,
    )
    const rows = container.querySelectorAll('[data-testid="message-row"]')
    expect(rows.length).toBe(100)
    for (const element of container.querySelectorAll<HTMLElement>('*')) {
      const className = typeof element.className === 'string' ? element.className : ''
      expect(className).not.toMatch(/backdrop-(blur|filter)/)
      expect(element.getAttribute('style') ?? '').not.toMatch(/backdrop-filter/)
      const computed = window.getComputedStyle(element)
      expect(computed.backdropFilter || 'none').toBe('none')
    }
  })
})

/** 拼出旧桥接类名前缀，避免本文件自匹配（守卫要扫到自己的源码）。 */
const LEGACY_PREFIX = ['v', '7', '-'].join('')

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full, out)
    else out.push(full)
  }
  return out
}

const SOURCE_FILES = walk(WEB_SRC).filter((file) => /\.(ts|tsx|css)$/.test(file))

describe('改版残留与文件行数', () => {
  it('web/src 里不再有旧桥接类名', () => {
    const offenders = SOURCE_FILES.filter((file) => fs.readFileSync(file, 'utf8').includes(LEGACY_PREFIX))
    expect(offenders).toEqual([])
  })

  it('所有 .ts/.tsx 文件 ≤ 350 行', () => {
    const tooLong = SOURCE_FILES.filter((file) => /\.tsx?$/.test(file))
      .map((file) => ({ file: path.relative(WEB_SRC, file), lines: fs.readFileSync(file, 'utf8').split('\n').length }))
      .filter((item) => item.lines > 350)
    expect(tooLong).toEqual([])
  })

  it('本守卫文件自身 ≤ 220 行', () => {
    const lines = fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').length
    expect(lines).toBeLessThanOrEqual(220)
  })
})
