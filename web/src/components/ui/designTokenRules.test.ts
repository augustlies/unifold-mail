// @vitest-environment jsdom
// DESIGN.md「层级与阴影」「动效」「墨蓝只用于勾选等」在 shadcn 组件上的落地检查。
// 源码扫描用 Vite 的 import.meta.glob ?raw（web 无 @types/node）。
import { cleanup, render, screen } from '@testing-library/react'
import { createElement as h } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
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

// select.tsx 的浮层高度由 .porcelain-glass 声明，用该类名当浮层标记。
const SELECT_OVERLAY_MARK = 'porcelain-glass'

// M8-P02 白瓷阴影：非浮层组件只允许令牌阴影类（DESIGN.md「层级与阴影」）。
const TOKEN_SHADOWS = new Set([
  'shadow-porcelain',
  'shadow-porcelain-raised',
  'shadow-porcelain-float',
  'shadow-porcelain-btn',
  'shadow-cobalt',
  // 阅读区左缘唯一非令牌阴影（DESIGN.md）。
  'shadow-pane',
])

// 裸阴影类（shadow / shadow-sm / md / lg / xl / 2xl / inner）一律禁止；
// 任意值写法（[box-shadow:inset_...]）是输入框内凹瓷槽，不是高度声明，不算裸阴影类。
function shadowClassTokens(src: string): string[] {
  return src
    .split(/[\s"'`]+/)
    .map((token) => token.replace(/^.*:/, ''))
    .filter((token) => /^shadow(-|$)/.test(token))
}

function bareShadowOffenders(src: string): string[] {
  return shadowClassTokens(src).filter((token) => !TOKEN_SHADOWS.has(token) && token !== 'shadow-none')
}

function classOf(el: Element): string[] {
  return el.className.toString().split(/\s+/)
}

function shadowsOf(el: Element): string[] {
  return classOf(el).filter((c) => /^shadow(-|$)/.test(c))
}

function expectNoShadow(el: Element) {
  expect(shadowsOf(el)).toEqual([])
}

describe('阴影只留给浮层与白瓷令牌', () => {
  it('源码扫描到了全部 ui 组件', () => {
    expect(Object.keys(sources).length).toBeGreaterThanOrEqual(24)
  })

  it('非浮层组件源码里没有裸阴影类，只允许 shadow-porcelain* / shadow-cobalt 令牌阴影', () => {
    const offenders = Object.entries(sources)
      .filter(([file]) => !OVERLAY_FILES.has(file))
      .flatMap(([file, src]) => bareShadowOffenders(src).map((token) => `${file}: ${token}`))
    expect(offenders).toEqual([])
  })

  it('select.tsx 只有下拉内容（.porcelain-glass 磨砂浮层）带浮层高度，触发器不带阴影', () => {
    const src = sources['./select.tsx'] ?? ''
    expect(src).toContain(SELECT_OVERLAY_MARK)
    const lines = src
      .split('\n')
      .filter((line) => shadowClassTokens(line).length > 0)
    for (const line of lines) expect(line).toContain(SELECT_OVERLAY_MARK)
    // 触发器段（SelectTrigger 到 SelectScrollUpButton 之间）不得出现阴影类。
    const trigger = src.slice(src.indexOf('const SelectTrigger'), src.indexOf('const SelectScrollUpButton'))
    expect(shadowClassTokens(trigger)).toEqual([])
  })

  it.each([
    ['Button default', () => h(Button, null, '主'), 'shadow-cobalt'],
    ['Button outline', () => h(Button, { variant: 'outline' }, '主'), 'shadow-porcelain-btn'],
    ['Button secondary', () => h(Button, { variant: 'secondary' }, '主'), 'shadow-porcelain-btn'],
  ] as const)('%s 只挂令牌阴影', (_name, make, expected) => {
    render(make())
    expect(shadowsOf(screen.getByText('主'))).toEqual([expected])
  })

  it.each([
    ['Button destructive', () => h(Button, { variant: 'destructive' }, '主')],
    ['Button ghost', () => h(Button, { variant: 'ghost' }, '主')],
    ['Badge default', () => h(Badge, null, '主')],
    ['Badge destructive', () => h(Badge, { variant: 'destructive' }, '主')],
  ] as const)('%s 渲染后不带阴影', (_name, make) => {
    render(make())
    expectNoShadow(screen.getByText('主'))
  })

  it('Input、Textarea、Tabs 渲染后不带阴影；开关只有圆珠挂 shadow-porcelain-btn 令牌阴影', () => {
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
    const thumbs = Array.from(sw.children)
    expect(thumbs).toHaveLength(1)
    expect(shadowsOf(thumbs[0]!)).toEqual(['shadow-porcelain-btn'])
    expectNoShadow(screen.getByRole('tab', { name: '甲' }))
  })
})

describe('勾选框、骨架、提示框与表格', () => {
  it('Checkbox 只有内凹釉影（任意值属性），不挂 shadow 令牌或裸阴影', () => {
    render(h(Checkbox, { 'aria-label': '已读', defaultChecked: true }))
    const box = screen.getByRole('checkbox', { name: '已读' })
    expect(shadowsOf(box)).toEqual([])
    expect(box.className).toContain('[box-shadow:inset_0_1px_2px_0_rgb(var(--porcelain-shadow-rgb)/0.1)]')
  })

  it('Skeleton、Alert、Table 渲染后不带阴影：高度只声明一次，不叠鬼影', () => {
    render(
      h('div', null,
        h(Skeleton, { id: 'skeleton' }),
        h(Alert, null, '提示'),
        h(Table, null,
          h(TableHeader, null, h(TableRow, null, h(TableHead, null, '列'))),
          h(TableBody, null, h(TableRow, null, h(TableCell, null, '值'))),
        ),
      ),
    )
    expectNoShadow(document.getElementById('skeleton')!)
    expectNoShadow(screen.getByRole('alert'))
    expectNoShadow(screen.getByRole('table'))
    for (const row of screen.getAllByRole('row')) expectNoShadow(row)
    expectNoShadow(screen.getByRole('columnheader', { name: '列' }))
    expectNoShadow(screen.getByRole('cell', { name: '值' }))
  })
})

describe('Card', () => {
  it('16px 圆角 + 单次 shadow-porcelain，不再叠 1px 裸边框', () => {
    render(h(Card, { 'data-testid': 'card' } as Parameters<typeof Card>[0]))
    const cls = classOf(screen.getByTestId('card'))
    expect(cls).toContain('rounded-card')
    expect(cls).toContain('bg-card')
    expect(cls).toContain('shadow-porcelain')
    expect(cls).not.toContain('border')
    expect(cls).not.toContain('rounded-lg')
  })

  it('raised 态换成凸起瓷砖底与更厚的 porcelain-raised 阴影', () => {
    render(h(Card, { 'data-testid': 'card', raised: true } as Parameters<typeof Card>[0]))
    const cls = classOf(screen.getByTestId('card'))
    expect(cls).toContain('bg-porcelain-raised')
    expect(cls).toContain('shadow-porcelain-raised')
    expect(cls).not.toContain('shadow-porcelain')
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
