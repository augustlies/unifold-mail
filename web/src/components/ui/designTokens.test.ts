// @vitest-environment jsdom
// 任务卡要求 .test.ts，故用 createElement（h）而不写 JSX。
import { cleanup, render, screen } from '@testing-library/react'
import { createElement as h } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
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
