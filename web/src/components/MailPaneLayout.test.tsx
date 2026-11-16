// @vitest-environment jsdom
// M8-P20 三处预览问题的回归守卫（每条问题一条用例 + 一条 CSS 源头守卫）：
//   1. 墨釉（.dark）下阅读区内边距丢失：内距必须写在主题无关的工具类上，且样式表里不许有「浅色专属 padding」；
//   2. 多邮箱会话的分类标 + 来源标越出卡片右边界：标签区 `min-w-0` 可收缩、胶囊 `truncate` + `title`；
//   3. 凸起瓷砖左上角勾选框压住发件人名：勾选框占自己的一格，行内容左内距让开 12px。
import type { Account, MessageDetail, MessageSummary, ThreadDetail, UnifoldClient } from '@unifold/shared'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
// @ts-expect-error node builtins are available in vitest
import fs from 'node:fs'
// @ts-expect-error node builtins are available in vitest
import path from 'node:path'
// @ts-expect-error node builtins are available in vitest
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MessageRow } from './MessageRow'
import { ThreadReader } from './ThreadReader'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const NOW = 1_760_000_000

const ACCOUNTS = [
  { id: 'acc-1', email_address: 'me@gmail.com', display_name: 'me@gmail.com' },
  { id: 'acc-2', email_address: 'me@school.edu.cn', display_name: 'me@school.edu.cn' },
] as unknown as Account[]

/** 同一会话同时来自两个邮箱（GitHub [30]），两个来源标 + 分类标挤在同一行。 */
const MULTI_MAILBOX = {
  id: 'msg-1', user_id: 'u1', account_id: 'acc-1', folder_id: 'f-1', remote_uid: 7, modseq: 3,
  message_id: '<gh-1@github.com>', x_gm_msgid: '', x_gm_thrid: '', thread_id: 'thr-1',
  in_reply_to: '', references_header: '', subject: '你的 GitHub 登录验证码', from_name: 'GitHub',
  from_address: 'noreply@github.com', to_json: '[]', cc_json: '[]', bcc_json: '[]', reply_to_json: '[]',
  snippet: '您的验证码为 482913，五分钟内有效。', body_fetched: false, is_read: false, is_starred: false,
  is_answered: false, is_draft: false, has_attachments: false, attachment_names: '', size_bytes: 2048,
  sent_at: NOW, received_at: NOW, created_at: NOW, updated_at: NOW, ai_category: 'important',
  locations: [
    { account_id: 'acc-1', folder_id: 'f-1', folder_role: 'inbox' },
    { account_id: 'acc-2', folder_id: 'f-9', folder_role: 'inbox' },
  ],
  thread_count: 30,
} as unknown as MessageSummary

const THREAD: ThreadDetail = {
  thread_id: 'thr-1',
  messages: [{
    message: { ...MULTI_MAILBOX, body_fetched: true },
    body_plain: '您的验证码为 482913。',
    body_html: '<p>您的验证码为 482913。</p>',
    attachments: [],
  } as MessageDetail],
}

afterEach(cleanup)

/** 从 className 里取 Tailwind 间距工具类的像素值（1 = 4px，支持 `lg:` 变体）。 */
function spacingPx(className: string, utility: string, variant = ''): number | null {
  const prefix = variant ? `${variant}:` : ''
  const token = className.split(/\s+/).find((item) => item.startsWith(`${prefix}${utility}-`))
  if (!token) return null
  const value = Number(token.slice(`${prefix}${utility}-`.length))
  return Number.isFinite(value) ? value * 4 : null
}

describe('M8-P20 阅读区内边距与主题无关', () => {
  it('阅读滚动容器自带 40px 左右内距，且不带任何 dark: 变体', () => {
    const client = {
      getThread: vi.fn().mockResolvedValue(THREAD),
      attachmentDownloadUrl: vi.fn().mockReturnValue('/api/v1/attachments/x/download'),
    }
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={queryClient}>
        <ThreadReader client={client as unknown as UnifoldClient} threadId="thr-1" />
      </QueryClientProvider>,
    )
    const aside = screen.getByRole('complementary')
    const scroll = [...aside.children].find((el) => el.className.includes('lg:overflow-y-auto'))
    expect(scroll).toBeTruthy()
    const className = scroll?.className ?? ''
    // 内距只由主题无关的 lg:px-10 提供（40px ≥ 32px 验收线），墨釉下同样生效。
    expect(spacingPx(className, 'px', 'lg')).toBeGreaterThanOrEqual(32)
    expect(className).not.toMatch(/(^|\s)dark:/)
    // 外层 aside 桌面端不叠加自己的左右内距，避免与滚动容器重复或互相覆盖。
    expect(spacingPx(aside.className, 'px', 'lg')).toBe(0)
  })

  it('porcelain.css 里没有任何 .dark 作用域规则声明 padding（旧 bug 的形状）', () => {
    const css = fs.readFileSync(path.resolve(HERE, '../styles/porcelain.css'), 'utf8')
    const body = css.replace(/\/\*[\s\S]*?\*\//g, '')
    const offenders: string[] = []
    for (const block of body.split('}')) {
      const [selector = '', declarations = ''] = block.split('{')
      if (!selector.includes('.dark')) continue
      if (/(^|[;\s])padding(-[a-z]+)?\s*:/.test(declarations)) offenders.push(selector.trim())
    }
    expect(offenders).toEqual([])
  })
})

describe('M8-P20 多邮箱会话的标签区不越出卡片', () => {
  it('标签区可收缩、胶囊单行截断并带 title，手机端可换行', () => {
    render(
      <MessageRow message={MULTI_MAILBOX} accounts={ACCOUNTS} active={false}
        onSelect={vi.fn()} onToggleSelect={vi.fn()} onOpenContextMenu={vi.fn()} />,
    )
    const pills = screen.getAllByTestId('location-pill')
    expect(pills).toHaveLength(2)
    const pillGroup = pills[0]?.parentElement as HTMLElement
    // 标签区整体允许收缩（旧代码 shrink-0 把内容顶出卡片右边界）。
    expect(pillGroup.className).toContain('min-w-0')
    expect(pillGroup.className).toContain('flex-wrap')
    for (const pill of pills) {
      expect(pill.className).toContain('min-w-0')
      expect(pill.className).toContain('max-w-full')
      // 完整来源写在 title 里，截断后仍可悬停查看。
      expect(pill.getAttribute('title')).toBe(pill.textContent)
      expect(pill.querySelector('span.truncate')).toBeTruthy()
    }
    // 分类标与来源标同排的那一层也必须是可收缩的 flex 容器。
    const labelGroup = screen.getByTestId('category-badge').parentElement as HTMLElement
    expect(labelGroup.className).toContain('min-w-0')
    expect(labelGroup.className).not.toContain('shrink-0')
  })
})

describe('M8-P20 勾选框与发件人名互不重叠', () => {
  it('桌面勾选框右缘与发件人名左缘留出 ≥12px，手机端同样不压字', () => {
    render(
      <MessageRow message={MULTI_MAILBOX} accounts={ACCOUNTS} active selected
        onSelect={vi.fn()} onToggleSelect={vi.fn()} onOpenContextMenu={vi.fn()} />,
    )
    const row = screen.getByTestId('message-row')
    const box = screen.getByTestId('message-select-checkbox')
    const boxWidth = 16

    const desktopNameLeft = spacingPx(row.className, 'pl', 'lg')
    const desktopBoxLeft = spacingPx(box.className, 'left', 'lg')
    expect(desktopNameLeft).not.toBeNull()
    expect(desktopBoxLeft).not.toBeNull()
    expect((desktopNameLeft as number) - ((desktopBoxLeft as number) + boxWidth)).toBeGreaterThanOrEqual(12)

    // 手机端：px-4 + 首列 16px + gap-x-2 之后才是发件人名。
    const mobileNameLeft = (spacingPx(row.className, 'px') as number)
      + spacingPx(row.className, 'gap-x')! + 16
    const mobileBoxLeft = spacingPx(box.className, 'left') as number
    expect(mobileNameLeft - (mobileBoxLeft + boxWidth)).toBeGreaterThanOrEqual(12)
  })
})
