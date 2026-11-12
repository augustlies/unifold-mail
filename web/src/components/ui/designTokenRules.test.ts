// @vitest-environment jsdom
// DESIGN.md「层级与阴影」「动效」「墨蓝只用于勾选等」在 shadcn 组件上的落地检查。
// 源码扫描用 Vite 的 import.meta.glob ?raw（web 无 @types/node）。
import { cleanup, render, screen } from '@testing-library/react'
import { createElement as h } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'

afterEach(cleanup)

const sources = import.meta.glob('./*.tsx', { query: '?raw', import: 'default', eager: true }) as Record<
  string,
  string
>

// 允许保留 shadcn 默认阴影的浮层（下拉、弹窗、提示、抽屉）。
const OVERLAY_FILES = new Set([
  './alert-dialog.tsx',
  './dialog.tsx',
  './dropdown-menu.tsx',
  './popover.tsx',
  './select.tsx',
  './sheet.tsx',
  './sonner.tsx',
])

// select.tsx 里只有 SelectContent（浮层）可带阴影。
const SELECT_OVERLAY_MARK = 'bg-popover'

const SHADOW = /(?:^|[\s"':])shadow(?:-(?:sm|md|lg|xl|2xl|inner))?(?=[\s"'])/

function shadowLines(src: string): string[] {
  return src.split('\n').filter((line) => SHADOW.test(line))
}

function classOf(el: Element): string[] {
  return el.className.toString().split(/\s+/)
}

function expectNoShadow(el: Element) {
  expect(classOf(el).filter((c) => /^shadow(-|$)/.test(c) && c !== 'shadow-pane')).toEqual([])
}

describe('阴影只留给浮层', () => {
  it('源码扫描到了全部 ui 组件', () => {
    expect(Object.keys(sources).length).toBeGreaterThanOrEqual(24)
  })

  it('非浮层组件源码里没有任何 shadow 工具类', () => {
    const offenders = Object.entries(sources)
      .filter(([file]) => !OVERLAY_FILES.has(file))
      .flatMap(([file, src]) => shadowLines(src).map((line) => `${file}: ${line.trim()}`))
    expect(offenders).toEqual([])
  })

  it('select.tsx 只有下拉内容（bg-popover）带阴影，触发器不带', () => {
    const lines = shadowLines(sources['./select.tsx'] ?? '')
    expect(lines.length).toBeGreaterThan(0)
    for (const line of lines) expect(line).toContain(SELECT_OVERLAY_MARK)
  })

  it.each([
    ['Button default', () => h(Button, null, '主')],
    ['Button outline', () => h(Button, { variant: 'outline' }, '主')],
    ['Button destructive', () => h(Button, { variant: 'destructive' }, '主')],
    ['Button secondary', () => h(Button, { variant: 'secondary' }, '主')],
    ['Badge default', () => h(Badge, null, '主')],
    ['Badge destructive', () => h(Badge, { variant: 'destructive' }, '主')],
  ] as const)('%s 渲染后不带阴影', (_name, make) => {
    render(make())
    expectNoShadow(screen.getByText('主'))
  })

  it('Input、Textarea、Switch、Tabs 渲染后不带阴影', () => {
    render(
      h('div', null,
        h(Input, { 'aria-label': '输入' }),
        h(Textarea, { 'aria-label': '多行' }),
        h(Switch, { 'aria-label': '开关' }),
        h(Tabs, { defaultValue: 'a' }, h(TabsList, null, h(TabsTrigger, { value: 'a' }, '甲'))),
      ),
    )
    expectNoShadow(screen.getByLabelText('输入'))
    expectNoShadow(screen.getByLabelText('多行'))
    const sw = screen.getByRole('switch', { name: '开关' })
    expectNoShadow(sw)
    for (const thumb of Array.from(sw.children)) expectNoShadow(thumb)
    expectNoShadow(screen.getByRole('tab', { name: '甲' }))
  })
})

describe('Card', () => {
  it('只有 1px 边框、6px 圆角（rounded-lg = --radius），不加阴影', () => {
    render(h(Card, { 'data-testid': 'card' } as Parameters<typeof Card>[0]))
    const cls = classOf(screen.getByTestId('card'))
    expect(cls).toContain('border')
    expect(cls).toContain('rounded-lg')
    expect(cls).not.toContain('rounded-xl')
    expectNoShadow(screen.getByTestId('card'))
  })
})

describe('Checkbox', () => {
  it('勾选态用墨蓝 accent，不用主按钮 primary', () => {
    render(h(Checkbox, { 'aria-label': '已读', defaultChecked: true }))
    const box = screen.getByRole('checkbox', { name: '已读' })
    expect(box.getAttribute('data-state')).toBe('checked')
    const cls = classOf(box)
    expect(cls).toContain('data-[state=checked]:bg-accent')
    expect(cls).toContain('data-[state=checked]:border-accent')
    expect(cls).toContain('data-[state=checked]:text-accent-foreground')
    expect(cls.filter((c) => /(^|:)(bg|border|text)-primary/.test(c))).toEqual([])
    expectNoShadow(box)
  })
})

describe('Sheet 动效', () => {
  it('150–200ms、ease-out，不用 ease-in-out 与 300/500ms', () => {
    const src = sources['./sheet.tsx'] ?? ''
    expect(src).toContain('ease-out')
    expect(src).not.toMatch(/ease-in-out/)
    const durations = [...src.matchAll(/duration-(\d+)/g)].map((m) => Number(m[1]))
    expect(durations.length).toBeGreaterThan(0)
    for (const ms of durations) {
      expect(ms).toBeGreaterThanOrEqual(150)
      expect(ms).toBeLessThanOrEqual(200)
    }
  })
})
