// @vitest-environment jsdom
// KW-04：阅读区占位（皮肤下替换白瓷占位）：水晶球 + 皮肤文案 + 原提示第二行，横飘幽灵不拦截、不进无障碍树。
// 白瓷占位文案由 pages/InboxI18n.test.tsx 覆盖；这里另查 InboxPage 只在皮肤下才换。
// @ts-expect-error node builtins are available in vitest
import fs from 'node:fs'
// @ts-expect-error node builtins are available in vitest
import path from 'node:path'
// @ts-expect-error node builtins are available in vitest
import { fileURLToPath } from 'node:url'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { setLocalePreference } from '../../appI18n'
import { KiroweenReaderPlaceholder } from './KiroweenReaderPlaceholder'

const HERE = path.dirname(fileURLToPath(import.meta.url))

afterEach(() => {
  cleanup()
  setLocalePreference('system')
})

describe('KiroweenReaderPlaceholder', () => {
  it('中文：皮肤文案在前，原提示作第二行；区域名不变', () => {
    setLocalePreference('zh-CN')
    render(<KiroweenReaderPlaceholder />)
    const region = screen.getByTestId('kiroween-reader-placeholder')
    expect(region.tagName).toBe('ASIDE')
    const lines = [...region.querySelectorAll('p')].map((p) => p.textContent)
    expect(lines).toEqual(['挑一封信，看看里面藏着什么……', '从左侧列表选择一封邮件，即可在这里阅读完整对话。'])
  })

  it('英文文案', () => {
    setLocalePreference('en-US')
    render(<KiroweenReaderPlaceholder />)
    expect(screen.getByText('Pick a letter… if you dare.')).toBeTruthy()
  })

  it('插画与横飘幽灵 aria-hidden、不拦截点击、不可聚焦，幽灵在会动的横条里', () => {
    render(<KiroweenReaderPlaceholder />)
    const region = screen.getByTestId('kiroween-reader-placeholder')
    for (const node of region.querySelectorAll('.kw-decor')) expect(node.getAttribute('aria-hidden')).toBe('true')
    for (const svg of region.querySelectorAll('svg')) expect(svg.getAttribute('focusable')).toBe('false')
    expect(region.querySelectorAll('button, a, input, [tabindex]').length).toBe(0)
    const ghost = screen.getByTestId('kiroween-reader-ghost')
    expect(ghost.querySelector('.kw-drift')).not.toBeNull()
    // 幽灵横条在文字之上的留白里（顶部 12%，高 48px），与文字段落不是同一层。
    expect(ghost.className).toMatch(/\babsolute\b.*\btop-\[12%\]/)
  })

  it('InboxPage 只在 Kiroween 皮肤下换成它，白瓷保留 MailOpen 占位', () => {
    const source = fs.readFileSync(path.resolve(HERE, '../../pages/InboxPage.tsx'), 'utf8')
    expect(source).toContain("if (haunted) return <KiroweenReaderPlaceholder />")
    expect(source).toContain("const haunted = useSkin() === 'kiroween'")
    expect(source).toContain('<MailOpen aria-hidden="true"')
  })
})
