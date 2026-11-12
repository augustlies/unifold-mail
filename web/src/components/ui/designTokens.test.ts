// @vitest-environment jsdom
// 任务卡要求 .test.ts，故用 createElement（h）而不写 JSX。
import { cleanup, render, screen } from '@testing-library/react'
import { createElement as h } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { cn } from '@/lib/utils'

afterEach(cleanup)

describe('cn', () => {
  it('后写的同类工具类覆盖前者', () => {
    expect(cn('px-2', 'px-4')).toBe('px-4')
  })

  it('忽略假值并保留不冲突的 class', () => {
    expect(cn('text-sm', false && 'hidden', undefined, 'font-medium')).toBe('text-sm font-medium')
  })
})

describe('Button', () => {
  it.each([
    ['default', 'bg-primary'],
    ['outline', 'border-input'],
    ['destructive', 'bg-destructive'],
    ['ghost', 'hover:bg-muted'],
  ] as const)('%s 变体带对应令牌 class', (variant, expected) => {
    render(h(Button, { variant }, '操作'))
    const button = screen.getByRole('button', { name: '操作' })
    expect(button.className).toContain(expected)
    expect(button.className).toContain('focus-visible:ring-ring')
  })

  it('悬停底用 muted 而不是墨蓝 accent', () => {
    render(h(Button, { variant: 'outline' }, '次要'))
    const cls = screen.getByRole('button', { name: '次要' }).className
    expect(cls).not.toMatch(/\bhover:bg-accent\b/)
    expect(cls).not.toMatch(/\bhover:text-accent-foreground\b/)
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

describe('Badge', () => {
  it.each([
    ['success', 'bg-success-soft', 'text-success'],
    ['warning', 'bg-warning-soft', 'text-warning'],
  ] as const)('%s 变体用浅底与同色文字', (variant, bg, text) => {
    render(h(Badge, { variant }, '状态'))
    const cls = screen.getByText('状态').className
    expect(cls).toContain(bg)
    expect(cls).toContain(text)
  })

  it('外部 className 经 cn 合并', () => {
    render(h(Badge, { className: 'px-1' }, '计数'))
    const cls = screen.getByText('计数').className.split(/\s+/)
    expect(cls).toContain('px-1')
    expect(cls).not.toContain('px-2.5')
  })
})

describe('Card', () => {
  it('渲染卡片结构并合并 class', () => {
    render(
      h(
        Card,
        { 'data-testid': 'card', className: 'p-2' } as Parameters<typeof Card>[0],
        h(CardHeader, null, h(CardTitle, null, '标题')),
        h(CardContent, null, '内容'),
      ),
    )
    const card = screen.getByTestId('card')
    expect(card.className).toContain('bg-card')
    expect(card.className).toContain('p-2')
    expect(screen.getByText('标题')).toBeTruthy()
    expect(screen.getByText('内容')).toBeTruthy()
  })
})
