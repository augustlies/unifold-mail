// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setLocalePreference } from '../appI18n'
import { RichTextEditor, isAllowedLink } from './RichTextEditor'

beforeEach(() => setLocalePreference('zh-CN'))
afterEach(cleanup)

function editor(): HTMLElement {
  return screen.getByRole('textbox', { name: '正文' })
}

function paste(target: HTMLElement, data: Record<string, string>) {
  fireEvent.paste(target, { clipboardData: { getData: (type: string) => data[type] ?? '' } })
}

/** 把光标放进编辑区末尾，模拟用户点进去后再操作。 */
function placeCaretAtEnd(target: HTMLElement) {
  const range = document.createRange()
  range.selectNodeContents(target)
  range.collapse(false)
  const selection = window.getSelection()!
  selection.removeAllRanges()
  selection.addRange(range)
}

describe('RichTextEditor 粘贴清洗', () => {
  it('粘贴 <img onerror> 与脚本被清洗，只留安全排版', () => {
    const onChange = vi.fn()
    render(<RichTextEditor label="正文" onChange={onChange} />)
    placeCaretAtEnd(editor())
    paste(editor(), {
      'text/html': '<p>你好<b>朋友</b></p><img src="x" onerror="alert(1)"><script>alert(2)</script><a href="javascript:alert(3)">点</a>',
      'text/plain': '你好朋友',
    })
    const html = editor().innerHTML
    expect(html).toContain('<b>朋友</b>')
    expect(html).not.toMatch(/<img|onerror|<script|javascript:/i)
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ html }))
  })

  it('只有纯文本时按文本插入，不解析标签', () => {
    render(<RichTextEditor label="正文" />)
    placeCaretAtEnd(editor())
    paste(editor(), { 'text/plain': '<img src=x onerror=alert(1)>' })
    expect(editor().querySelector('img')).toBeNull()
    expect(editor().textContent).toBe('<img src=x onerror=alert(1)>')
  })

  it('初始内容也经过同一白名单', () => {
    render(<RichTextEditor label="正文" initialHtml={'<p>引用</p><img src="x" onerror="alert(1)">'} />)
    expect(editor().innerHTML).toBe('<p>引用</p>')
  })
})

describe('RichTextEditor 链接', () => {
  it('isAllowedLink 只许 http/https/mailto', () => {
    expect(isAllowedLink('https://example.com/a')).toBe(true)
    expect(isAllowedLink('http://example.com')).toBe(true)
    expect(isAllowedLink('mailto:bob@example.org')).toBe(true)
    expect(isAllowedLink('javascript:alert(1)')).toBe(false)
    expect(isAllowedLink('data:text/html,hi')).toBe(false)
    expect(isAllowedLink('example.com')).toBe(false)
    expect(isAllowedLink('https://')).toBe(false)
  })

  it('javascript: 链接被拒绝并提示，合法链接插入成 <a>', () => {
    render(<RichTextEditor label="正文" initialHtml="<p>正文</p>" />)
    placeCaretAtEnd(editor())
    fireEvent.click(screen.getByRole('button', { name: '链接' }))
    const input = screen.getByLabelText('链接地址')
    fireEvent.change(input, { target: { value: 'javascript:alert(1)' } })
    fireEvent.click(screen.getByRole('button', { name: '插入链接' }))
    expect(screen.getByRole('alert').textContent).toContain('http、https 或 mailto')
    expect(editor().querySelector('a')).toBeNull()

    fireEvent.change(input, { target: { value: 'https://example.com/doc' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    const anchor = editor().querySelector('a')
    expect(anchor?.getAttribute('href')).toBe('https://example.com/doc')
    expect(screen.queryByLabelText('链接地址')).toBeNull()
  })
})

describe('RichTextEditor 工具栏无障碍', () => {
  it('工具栏有名称，切换类按钮带 aria-pressed，只占一个 Tab 停靠点并可方向键移动', () => {
    render(<RichTextEditor label="正文" />)
    const toolbar = screen.getByRole('toolbar', { name: '正文格式' })
    const buttons = Array.from(toolbar.querySelectorAll('button'))
    expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual([
      '加粗', '斜体', '下划线', '项目符号', '编号', '引用', '链接', '清除格式',
    ])
    expect(screen.getByRole('button', { name: '加粗' }).getAttribute('aria-pressed')).toBe('false')
    expect(screen.getByRole('button', { name: '清除格式' }).hasAttribute('aria-pressed')).toBe(false)
    expect(buttons.filter((b) => b.tabIndex === 0)).toHaveLength(1)
    buttons[0]!.focus()
    fireEvent.keyDown(toolbar, { key: 'ArrowRight' })
    expect(document.activeElement).toBe(buttons[1])
    fireEvent.keyDown(toolbar, { key: 'End' })
    expect(document.activeElement).toBe(buttons[7])
    fireEvent.keyDown(toolbar, { key: 'ArrowRight' })
    expect(document.activeElement).toBe(buttons[0])
  })
})
