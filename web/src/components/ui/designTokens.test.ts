// @vitest-environment jsdom
// 任务卡要求 .test.ts，故用 createElement（h）而不写 JSX。
import { cleanup, render, screen } from '@testing-library/react'
import { createElement as h } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { cn } from '@/lib/utils'

afterEach(cleanup)

describe('cn', () => {
  it('后写的同类工具类覆盖前者，假值被忽略', () => {
    expect(cn('px-2', 'px-4')).toBe('px-4')
    expect(cn('text-sm', false && 'hidden', undefined, 'font-medium')).toBe('text-sm font-medium')
  })
})

describe('Button', () => {
  it.each([
    ['default', 'bg-primary', 'shadow-cobalt'],
    ['outline', 'border-input', 'shadow-porcelain-btn'],
    ['secondary', 'border-input', 'shadow-porcelain-btn'],
    ['destructive', 'bg-destructive', undefined],
  ] as const)('%s 变体带对应白瓷令牌 class', (variant, expected, shadow) => {
    render(h(Button, { variant }, '操作'))
    const cls = screen.getByRole('button', { name: '操作' }).className
    expect(cls).toContain(expected)
    expect(cls).toContain('focus-visible:ring-ring')
    if (shadow) expect(cls).toContain(shadow)
  })
  it('default 主按钮按下微缩 110ms，减少动效时取消缩放', () => {
    render(h(Button, null, '批准'))
    const cls = screen.getByRole('button', { name: '批准' }).className
    expect(cls).toContain('active:scale-[0.985]')
    expect(cls).toContain('motion-reduce:active:scale-100')
    expect(cls).toContain('duration-100')
  })
  it('禁用态换成降级底色与可读文字，不再靠半透明', () => {
    render(h(Button, { disabled: true }, '发送'))
    const cls = screen.getByRole('button', { name: '发送' }).className
    expect(cls).toContain('disabled:bg-primary-disabled')
    expect(cls).toContain('disabled:text-primary-disabled-foreground')
    expect(cls).not.toContain('disabled:opacity-50')
  })
  it('ghost 悬停用暖釉 muted 底，不用青花蓝 accent', () => {
    render(h(Button, { variant: 'ghost' }, '次要'))
    const cls = screen.getByRole('button', { name: '次要' }).className
    expect(cls).toContain('hover:bg-muted')
    expect(cls).not.toMatch(/\bhover:bg-accent\b/)
    expect(cls).not.toMatch(/\bhover:text-accent-foreground\b/)
  })
  it('shape="pill" 供胶囊按钮复用', () => {
    render(h(Button, { shape: 'pill' }, '胶囊'))
    expect(screen.getByRole('button', { name: '胶囊' }).className).toContain('rounded-full')
  })
  it('外部 className 经 cn 合并并覆盖默认内边距', () => {
    render(h(Button, { className: 'px-8', size: 'sm' }, '保存'))
    const cls = screen.getByRole('button', { name: '保存' }).className.split(/\s+/)
    expect(cls).toContain('px-8')
    expect(cls).not.toContain('px-3')
  })
  it('icon 尺寸的图标按钮保留 aria-label', () => {
    render(h(Button, { variant: 'ghost', size: 'icon', 'aria-label': '刷新' }))
    expect(screen.getByRole('button', { name: '刷新' }).className).toContain('w-9')
  })
})

describe('Card', () => {
  it('普通态：16px 圆角白瓷板 + 单次 porcelain 阴影，不叠裸边框', () => {
    render(
      h(Card, { 'data-testid': 'card', className: 'p-2' } as Parameters<typeof Card>[0],
        h(CardHeader, null, h(CardTitle, null, '标题')), h(CardContent, null, '内容')),
    )
    const cls = screen.getByTestId('card').className.split(/\s+/)
    expect(cls).toEqual(expect.arrayContaining(['bg-card', 'rounded-card', 'shadow-porcelain', 'p-2']))
    expect(cls).not.toContain('border')
    expect(screen.getByText('标题')).toBeTruthy()
    expect(screen.getByText('内容')).toBeTruthy()
  })
  it('raised 态：凸起瓷砖底 + 更厚的 porcelain-raised 阴影', () => {
    render(h(Card, { 'data-testid': 'card', raised: true } as Parameters<typeof Card>[0]))
    const cls = screen.getByTestId('card').className.split(/\s+/)
    expect(cls).toEqual(expect.arrayContaining(['bg-porcelain-raised', 'shadow-porcelain-raised']))
    expect(cls).not.toContain('shadow-porcelain')
  })
})

describe('Input', () => {
  it('内凹白瓷槽：10px 圆角、--input 槽边、--faint 占位符、青花焦点环', () => {
    render(h(Input, { 'aria-label': '邮箱', placeholder: 'you@example.com' }))
    const cls = screen.getByLabelText('邮箱').className
    for (const token of ['rounded-md', 'border-input', 'bg-card', 'placeholder:text-faint', 'focus-visible:ring-ring', 'h-9']) {
      expect(cls).toContain(token)
    }
  })
})

describe('Badge', () => {
  it.each([
    ['success', 'bg-success-soft', 'text-success'],
    ['warning', 'bg-warning-soft', 'text-warning'],
    ['destructive', 'bg-destructive-soft', 'text-destructive'],
    ['secondary', 'bg-muted', 'text-foreground'],
  ] as const)('%s 变体用浅釉底与同色文字', (variant, bg, text) => {
    render(h(Badge, { variant }, '状态'))
    const cls = screen.getByText('状态').className
    expect(cls).toContain(bg)
    expect(cls).toContain(text)
    expect(cls).toContain('rounded-sm')
  })
  it('外部 className 经 cn 合并', () => {
    render(h(Badge, { className: 'px-1' }, '计数'))
    const cls = screen.getByText('计数').className.split(/\s+/)
    expect(cls).toContain('px-1')
    expect(cls).not.toContain('px-2.5')
  })
})

describe('Checkbox', () => {
  it('未勾选是内凹白瓷小方框：--input 槽边、--card 底与内凹釉影', () => {
    render(h(Checkbox, { 'aria-label': '已读' }))
    const cls = screen.getByRole('checkbox', { name: '已读' }).className
    for (const token of [
      'rounded-sm',
      'border-input',
      'bg-card',
      'focus-visible:ring-ring',
      'inset_0_1px_2px_0_rgb(var(--porcelain-shadow-rgb)/0.1)',
    ]) {
      expect(cls).toContain(token)
    }
  })
  it('勾选态换青花蓝 accent 底与反白对勾，不用主按钮 primary', () => {
    render(h(Checkbox, { 'aria-label': '已读', defaultChecked: true }))
    const box = screen.getByRole('checkbox', { name: '已读' })
    expect(box.getAttribute('data-state')).toBe('checked')
    for (const token of [
      'data-[state=checked]:bg-accent',
      'data-[state=checked]:border-accent',
      'data-[state=checked]:text-accent-foreground',
      'data-[state=checked]:[box-shadow:inset_0_1px_0_0_rgb(255_255_255/0.22)]',
    ]) {
      expect(box.className).toContain(token)
    }
    expect(box.className).not.toMatch(/(^|:)(bg|border|text)-primary/)
  })
  it('减少动效时只切底色，不做过渡', () => {
    render(h(Checkbox, { 'aria-label': '已读' }))
    expect(screen.getByRole('checkbox', { name: '已读' }).className).toContain('motion-reduce:transition-none')
  })
})

describe('Switch', () => {
  it('关闭态是暖釉内凹凹槽，开启态换青花蓝 accent 轨道', () => {
    render(h(Switch, { 'aria-label': '通知', defaultChecked: true }))
    const sw = screen.getByRole('switch', { name: '通知' })
    expect(sw.getAttribute('data-state')).toBe('checked')
    for (const token of [
      'rounded-full',
      'border-input',
      'bg-muted',
      'data-[state=checked]:bg-accent',
      'data-[state=checked]:border-accent',
      'focus-visible:ring-ring',
      'inset_0_1px_2px_0_rgb(var(--porcelain-shadow-rgb)/0.12)',
    ]) {
      expect(sw.className).toContain(token)
    }
    expect(sw.className).not.toContain('data-[state=checked]:bg-primary')
  })
  it('圆珠是带顶光的白瓷珠：单次 shadow-porcelain-btn 令牌阴影', () => {
    render(h(Switch, { 'aria-label': '通知' }))
    const thumb = screen.getByRole('switch', { name: '通知' }).children[0]
    expect(thumb).toBeTruthy()
    for (const token of [
      'rounded-full',
      'bg-[hsl(var(--primary-foreground))]',
      'shadow-porcelain-btn',
      'data-[state=checked]:translate-x-4',
      'motion-reduce:transition-none',
    ]) {
      expect(thumb!.className).toContain(token)
    }
  })
})

describe('Skeleton', () => {
  it('暖象牙浅釉柔和呼吸：bg-muted/85 + 慢速 pulse，减少动效时静止', () => {
    render(h(Skeleton, { id: 'skeleton', className: 'h-3 w-1/2' }))
    const cls = document.getElementById('skeleton')!.className
    expect(cls).toContain('bg-muted/85')
    expect(cls).toContain('rounded-md')
    expect(cls).toMatch(/animate-\[pulse_2\.4s_/)
    expect(cls).toContain('motion-reduce:animate-none')
    expect(cls).not.toContain('bg-primary/10')
    expect(cls.split(/\s+/)).toContain('h-3')
  })
})

describe('Alert', () => {
  it('默认变体是 10px 圆角温润浅釉提示框 + 暖瓷细边，不叠阴影', () => {
    render(
      h(Alert, null, h(AlertTitle, null, '已保存'), h(AlertDescription, null, '设置已生效')),
    )
    const el = screen.getByRole('alert')
    for (const token of ['rounded-md', 'border-porcelain-rim/80', 'bg-muted/65', 'text-foreground']) {
      expect(el.className).toContain(token)
    }
    expect(el.className).not.toContain('rounded-lg')
    expect(el.className).not.toMatch(/(^|\s)shadow(-|$)/)
    expect(screen.getByText('已保存')).toBeTruthy()
    expect(screen.getByText('设置已生效')).toBeTruthy()
  })
  it('destructive 变体默认带 --destructive-soft 浅底与钧红细边', () => {
    render(h(Alert, { variant: 'destructive' }, '发信失败'))
    const cls = screen.getByRole('alert').className
    for (const token of [
      'bg-destructive-soft',
      'border-destructive/40',
      'text-destructive',
      '[&>svg]:text-destructive',
    ]) {
      expect(cls).toContain(token)
    }
  })
})

describe('Table', () => {
  const renderTable = () =>
    render(
      h(Table, null,
        h(TableCaption, null, '近 24 小时验证码'),
        h(TableHeader, null,
          h(TableRow, null, h(TableHead, null, '邮箱'), h(TableHead, null, '时间')),
        ),
        h(TableBody, null,
          h(TableRow, null, h(TableCell, null, 'a@b.c'), h(TableCell, null, '12:30')),
        ),
      ),
    )

  it('表头是 bg-muted/60 暖石色槽 + 暖灰细线，字重 medium 次要文字色', () => {
    renderTable()
    const thead = screen.getByRole('table').querySelector('thead')
    expect(thead).toBeTruthy()
    expect(thead!.className).toContain('bg-muted/60')
    expect(thead!.className).toContain('[&_tr]:border-border/80')
    const th = screen.getByRole('columnheader', { name: '邮箱' })
    expect(th.className).toContain('font-medium')
    expect(th.className).toContain('text-muted-foreground')
    expect(th.className).not.toMatch(/(^|\s)shadow(-|$)/)
  })
  it('表体行只有暖灰细线与悬停釉底，数字 tabular-nums 对齐', () => {
    renderTable()
    const row = screen.getAllByRole('row')[1]
    expect(row).toBeTruthy()
    for (const token of [
      'border-b',
      'border-border/80',
      'hover:bg-muted/65',
      'data-[state=selected]:bg-selected',
      'tabular-nums',
    ]) {
      expect(row!.className).toContain(token)
    }
    expect(row!.className).not.toMatch(/(^|\s)shadow(-|$)/)
    expect(screen.getByText('近 24 小时验证码').className).toContain('text-muted-foreground')
  })
})
