// @vitest-environment jsdom
// M8-P04：标签页、下拉选择、抽屉、命令与提示的白瓷容器收口。
import '../../testing/resizeObserverStub'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { Command, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'

if (typeof Element !== 'undefined' && !Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = () => {}

afterEach(cleanup)

const expectClasses = (el: Element, classes: string[]) => {
  for (const cls of classes) expect(el.className).toContain(cls)
}

const renderSelect = (open: boolean) =>
  render(
    <Select open={open} value="a">
      <SelectTrigger aria-label="选择邮箱"><SelectValue placeholder="请选择" /></SelectTrigger>
      <SelectContent><SelectItem value="a">甲邮箱</SelectItem></SelectContent>
    </Select>,
  )

describe('白瓷交互容器', () => {
  it('Tabs：TabsList 是内凹暖釉槽，激活标签是凸起白瓷片（单次令牌阴影，无彩色粗边框）', () => {
    render(
      <Tabs defaultValue="inbox"><TabsList aria-label="文件夹">
        <TabsTrigger value="inbox">收件箱</TabsTrigger>
        <TabsTrigger value="sent">已发送</TabsTrigger>
      </TabsList></Tabs>,
    )
    expectClasses(screen.getByRole('tablist', { name: '文件夹' }), ['bg-muted', 'rounded-lg', 'p-1'])
    const active = screen.getByRole('tab', { name: '收件箱' })
    expect(active.getAttribute('data-state')).toBe('active')
    expect(screen.getByRole('tab', { name: '已发送' }).getAttribute('data-state')).toBe('inactive')
    expectClasses(active, [
      'data-[state=active]:bg-[hsl(var(--porcelain-raised))]',
      'data-[state=active]:shadow-porcelain-btn',
      'data-[state=active]:text-foreground',
    ])
    // 选中态只靠凸起瓷片表达，不叠彩色边框或额外焦点环。
    expect(active.className).not.toMatch(/data-\[state=active\]:(border|ring(?!-offset))/)
  })

  it('Select：触发器对齐 Input 的内凹瓷槽与青花焦点环', () => {
    renderSelect(false)
    expectClasses(screen.getByRole('combobox', { name: '选择邮箱' }), [
      'border-input',
      'bg-card',
      'focus-visible:ring-ring',
      'data-[placeholder]:text-faint',
      'inset_0_1px_2px_0_rgb(var(--porcelain-shadow-rgb)/0.07)',
    ])
  })

  it('Select：弹出面板走 .porcelain-glass 磨砂浮层，键盘选中项是暖釉圆槽', () => {
    renderSelect(true)
    const panel = document.querySelector('[role="listbox"]')
    expectClasses(panel!, ['porcelain-glass'])
    expect(panel!.className).not.toMatch(/\bshadow-md\b/)
    expectClasses(screen.getByRole('option', { name: '甲邮箱' }), ['focus:bg-selected', 'data-[highlighted]:bg-selected'])
  })

  it('Tooltip：墨玉底反白字的小浮片，柔和暖灰落影，减少动效时不播放入场动画', () => {
    render(
      <TooltipProvider delayDuration={0}><Tooltip open>
        <TooltipTrigger>全选</TooltipTrigger>
        <TooltipContent data-testid="tip">全选当前列表</TooltipContent>
      </Tooltip></TooltipProvider>,
    )
    expectClasses(screen.getByTestId('tip'), [
      'bg-foreground',
      'text-background',
      'motion-reduce:animate-none',
      '0_6px_16px_-6px_rgb(var(--porcelain-shadow-rgb)/0.45)',
    ])
  })

  it('Command：搜索栏用暖瓷分隔线，键盘选中项是暖釉圆槽', () => {
    render(
      <Command><CommandInput placeholder="搜索服务商" />
        <CommandList><CommandItem value="openai">OpenAI</CommandItem></CommandList>
      </Command>,
    )
    const input = screen.getByPlaceholderText('搜索服务商')
    expectClasses(input, ['placeholder:text-faint'])
    expectClasses(input.parentElement!, ['border-border/80'])
    const item = screen.getByRole('option', { name: 'OpenAI' })
    expectClasses(item, ['data-[selected=true]:bg-selected', 'data-[selected=true]:text-foreground'])
    expect(item.className).not.toContain('data-[selected=true]:bg-muted')
  })
})
