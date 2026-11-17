// @vitest-environment jsdom
// KW-03 守卫：白瓷/墨釉下，被本卡碰过的界面（邮件列表空状态、搜索空状态、未读点、审批空状态、外壳装饰）
// 与原来一模一样；只有 <html data-theme="kiroween"> 才换插画与文案。另查只有 kiroween.css 认得新加的中性钩子属性。
// @ts-expect-error node builtins are available in vitest
import fs from 'node:fs'
// @ts-expect-error node builtins are available in vitest
import path from 'node:path'
// @ts-expect-error node builtins are available in vitest
import { fileURLToPath } from 'node:url'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { Account, MessageSummary, UnifoldClient } from '@unifold/shared'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { setLocalePreference } from '../../appI18n'
import { ApprovalsPage } from '../../pages/ApprovalsPage'
import { MessageList } from '../MessageList'
import { KiroweenBackdrop, KiroweenSidebarDecor } from './KiroweenAtmosphere'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ACCOUNT = { id: 'acc-1', email_address: 'me@example.com', display_name: 'Me', color: '#2f6fed' } as unknown as Account
const UNREAD = {
  id: 'msg-1', account_id: 'acc-1', folder_id: 'fld-1', thread_id: 'thr-1', from_address: 'a@example.com',
  from_name: 'Alice', subject: 'Hello', snippet: 'Snippet', received_at: 1_700_000_000_000,
  sent_at: 1_700_000_000_000, is_read: false, is_starred: false, has_attachments: false, thread_count: 1,
} as unknown as MessageSummary

afterEach(() => {
  cleanup()
  document.documentElement.removeAttribute('data-theme')
  setLocalePreference('system')
})

function withQuery(node: ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(<QueryClientProvider client={qc}>{node}</QueryClientProvider>)
}

function list(messages: MessageSummary[], searchQuery = '') {
  const client = {
    listMessages: vi.fn().mockResolvedValue({ messages, total: messages.length, next_cursor: '', engine: 'fts5' }),
  } as unknown as UnifoldClient
  return withQuery(
    <MessageList client={client} accounts={[ACCOUNT]} selection={{ accountId: 'acc-1', folderRole: 'inbox', folderId: 'fld-1' }}
      searchQuery={searchQuery} remoteSearch={false} unreadOnly={false} activeThreadId={null} onSelectThread={vi.fn()} />,
  )
}

function approvals() {
  const client = { listApprovals: vi.fn().mockResolvedValue({ approvals: [] }) } as unknown as UnifoldClient
  return withQuery(<ApprovalsPage client={client} />)
}

describe('白瓷皮肤保持原样', () => {
  it('邮件列表与搜索空状态：原 lucide 图标与原文案，没有万圣节插画', async () => {
    setLocalePreference('zh-CN')
    const { container, unmount } = list([])
    await waitFor(() => expect(screen.getByText('这里还没有邮件')).toBeTruthy())
    expect(container.querySelector('svg.lucide-inbox')).not.toBeNull()
    expect(container.querySelector('[data-testid^="kiroween-"], .kw-decor')).toBeNull()
    unmount()
    list([], 'zzz')
    await waitFor(() => expect(screen.getByText('这里还没有邮件')).toBeTruthy())
    expect(screen.queryByTestId('kiroween-empty-search')).toBeNull()
  })

  it('未读点仍是原来的圆点类名，可访问名不变', async () => {
    setLocalePreference('zh-CN')
    list([UNREAD])
    const dot = await screen.findByTestId('unread-dot')
    expect(dot.className).toContain('rounded-full')
    expect(dot.className).toContain('bg-accent')
    expect(dot.getAttribute('role')).toBe('img')
    expect(dot.getAttribute('aria-label')).toBe('未读')
  })

  it('审批空状态：原图标与原文案', async () => {
    setLocalePreference('zh-CN')
    approvals()
    const empty = await screen.findByTestId('approvals-empty')
    expect(empty.textContent).toContain('没有待确认的发信请求')
    expect(empty.querySelector('svg.lucide-inbox')).not.toBeNull()
    expect(empty.querySelector('.kw-decor')).toBeNull()
  })

  it('外壳背景层与侧栏蛛网不渲染', () => {
    const { container } = render(<><KiroweenBackdrop /><KiroweenSidebarDecor /></>)
    expect(container.innerHTML).toBe('')
  })
})

describe('Kiroween 皮肤换插画与文案', () => {
  it('邮件列表空 → 墓碑；搜索空 → 南瓜灯；中英文案都有', async () => {
    document.documentElement.setAttribute('data-theme', 'kiroween')
    setLocalePreference('zh-CN')
    const first = list([])
    await waitFor(() => expect(screen.getByText('这里静得像墓地……')).toBeTruthy())
    expect(screen.getByTestId('kiroween-empty-inbox').getAttribute('aria-hidden')).toBe('true')
    first.unmount()
    setLocalePreference('en-US')
    list([], 'zzz')
    await waitFor(() => expect(screen.getByText("The jack-o'-lantern searched every corner")).toBeTruthy())
    expect(screen.getByTestId('kiroween-empty-search')).toBeTruthy()
  })

  it('审批空状态 → 坩埚与「咒语」文案', async () => {
    document.documentElement.setAttribute('data-theme', 'kiroween')
    setLocalePreference('zh-CN')
    approvals()
    const empty = await screen.findByTestId('approvals-empty')
    expect(empty.textContent).toContain('没有待审批的咒语')
    expect(empty.querySelector('[data-testid="kiroween-empty-approvals"]')).not.toBeNull()
  })

  it('未读点只多一个中性钩子属性，可访问名不变', async () => {
    document.documentElement.setAttribute('data-theme', 'kiroween')
    setLocalePreference('en-US')
    list([UNREAD])
    const dot = await screen.findByTestId('unread-dot')
    expect(dot.getAttribute('data-dot')).toBe('unread')
    expect(dot.getAttribute('aria-label')).toBe('Unread')
  })
})

describe('中性钩子属性只有 kiroween.css 认得', () => {
  it('其他样式表不出现 data-shell / data-dot / data-slot / data-badge 选择器', () => {
    const stylesDir = path.resolve(HERE, '../../styles')
    const others = fs.readdirSync(stylesDir).filter((f: string) => f.endsWith('.css') && f !== 'kiroween.css')
    const sources = [...others.map((f: string) => path.join(stylesDir, f)), path.resolve(HERE, '../../index.css'), path.resolve(HERE, '../../../vite.config.ts')]
      .filter((f: string) => fs.existsSync(f))
    for (const file of sources) {
      expect(fs.readFileSync(file, 'utf8'), file).not.toMatch(/\[data-(shell|dot|slot|badge)/)
    }
  })
})
