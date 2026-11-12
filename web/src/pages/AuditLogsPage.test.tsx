// @vitest-environment jsdom
import { UnifoldApiError, type AuditLogEntry, type UnifoldClient } from '@unifold/shared'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AUDIT_DETAIL_MAX_CHARS, AUDIT_PAGE_SIZE, AuditLogsPage } from './AuditLogsPage'

const T1 = Date.UTC(2026, 0, 2, 3, 4, 5)
const T2 = Date.UTC(2026, 0, 2, 4, 5, 6)
const T3 = Date.UTC(2026, 0, 2, 5, 6, 7)

function makeEntry(overrides: Partial<AuditLogEntry> = {}): AuditLogEntry {
  return {
    id: 1,
    user_id: 'u1',
    actor_type: 'user',
    actor_id: 'u1',
    actor_name: '',
    action: 'auth.login',
    target_type: 'session',
    target_id: 'sess-1',
    ip_address: '203.0.113.7',
    detail_json: '{"reason":"ok"}',
    created_at: T1,
    ...overrides,
  }
}

function agentEntry(overrides: Partial<AuditLogEntry> = {}): AuditLogEntry {
  return makeEntry({
    id: 2,
    actor_type: 'agent_token',
    actor_id: 'tok-1',
    action: 'search_emails',
    target_type: 'mcp',
    target_id: 'search_emails',
    detail_json: JSON.stringify({
      name: '收件箱助手',
      token_prefix: 'gy_pat_ab12c',
      arguments: { query: '发票', body: '[omitted 42 bytes]' },
    }),
    created_at: T2,
    ...overrides,
  })
}

function page(entries: AuditLogEntry[], offset = 0) {
  return { audit_logs: entries, limit: AUDIT_PAGE_SIZE, offset }
}

function fakeClient(pages: AuditLogEntry[][]) {
  const listAuditLogs = vi.fn()
  pages.forEach((entries, index) => {
    listAuditLogs.mockResolvedValueOnce(page(entries, index * AUDIT_PAGE_SIZE))
  })
  return { listAuditLogs }
}

function renderPage(client: ReturnType<typeof fakeClient>) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  render(
    <QueryClientProvider client={queryClient}>
      <AuditLogsPage client={client as unknown as UnifoldClient} />
    </QueryClientProvider>,
  )
}

function rows(): HTMLElement[] {
  return screen.queryAllByTestId('audit-row')
}

/** 取第 index 行；调用前已用 waitFor 断言行数，缺失即测试失败。 */
function row(index = 0): HTMLElement {
  const found = rows()[index]
  if (!found) throw new Error(`audit row ${index} is missing`)
  return found
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('AuditLogsPage 审计日志列表', () => {
  it('渲染时间、执行者类型、令牌标识、动作与展开详情', async () => {
    renderPage(fakeClient([[agentEntry({ actor_name: '收件箱助手' })]]))

    const card = (await screen.findByTestId('audit-row')) as HTMLElement
    expect(within(card).getByTestId('audit-actor').textContent).toBe('AI 令牌 · 收件箱助手')
    expect(within(card).getByText('搜索邮件')).toBeTruthy()
    expect(within(card).getByText('search_emails')).toBeTruthy()
    expect(within(card).getByText(new Date(T2).toLocaleString('zh-CN', { hour12: false }))).toBeTruthy()

    fireEvent.click(within(card).getByText('展开详情'))
    expect(within(card).getByText('tok-1')).toBeTruthy()
    expect(within(card).getByText('mcp · search_emails')).toBeTruthy()
    expect(within(card).getByText('203.0.113.7')).toBeTruthy()
  })

  it('人类执行者显示用户名称，且按后端返回顺序（倒序）渲染', async () => {
    renderPage(fakeClient([[agentEntry({ actor_name: '收件箱助手' }), makeEntry({ id: 3, actor_name: 'alice', created_at: T3 })]]))

    await waitFor(() => expect(rows()).toHaveLength(2))
    const first = row(0)
    const second = row(1)
    expect(within(first).getByTestId('audit-actor').textContent).toBe('AI 令牌 · 收件箱助手')
    expect(within(second).getByTestId('audit-actor').textContent).toBe('人类 · alice')
    expect(within(second).getByText('登录')).toBeTruthy()
  })

  it('展开 detail_json 显示格式化 JSON，超长内容被截断', async () => {
    const long = JSON.stringify({ note: 'x'.repeat(AUDIT_DETAIL_MAX_CHARS + 50) })
    renderPage(fakeClient([[makeEntry({ detail_json: long })]]))

    const card = (await screen.findByTestId('audit-row')) as HTMLElement
    expect(within(card).queryByTestId('audit-detail')).toBeNull()
    fireEvent.click(within(card).getByText('展开详情'))

    const detail = within(card).getByTestId('audit-detail')
    expect(detail.textContent?.startsWith('{\n  "note": "xxx')).toBe(true)
    expect(detail.textContent?.endsWith('…')).toBe(true)
    expect(detail.textContent?.length).toBeLessThanOrEqual(AUDIT_DETAIL_MAX_CHARS + 1)
    fireEvent.click(within(card).getByText('收起详情'))
    expect(within(card).queryByTestId('audit-detail')).toBeNull()
  })

  it('「加载更多」按 offset 拼接下一页', async () => {
    const first = Array.from({ length: AUDIT_PAGE_SIZE }, (_, i) =>
      makeEntry({ id: i + 1, created_at: T1 + i }),
    )
    const client = fakeClient([first, [makeEntry({ id: 99, action: 'auth.logout', created_at: T3 })]])
    renderPage(client)

    await waitFor(() => expect(rows()).toHaveLength(AUDIT_PAGE_SIZE))
    expect(client.listAuditLogs).toHaveBeenCalledWith({ limit: AUDIT_PAGE_SIZE, offset: undefined })

    fireEvent.click(screen.getByText('加载更多'))
    await waitFor(() => expect(rows()).toHaveLength(AUDIT_PAGE_SIZE + 1))
    expect(client.listAuditLogs).toHaveBeenLastCalledWith({
      limit: AUDIT_PAGE_SIZE,
      offset: AUDIT_PAGE_SIZE,
    })
    expect(screen.getByText(`已加载 ${AUDIT_PAGE_SIZE + 1} 条`)).toBeTruthy()
    expect(screen.queryByText('加载更多')).toBeNull()
  })

  it('按执行者类型前端过滤，按动作关键词调用后端 action 参数分页', async () => {
    const client = fakeClient([
      [agentEntry(), makeEntry({ id: 3, action: 'auth.logout', created_at: T3 })],
      [makeEntry({ id: 4, action: 'auth.logout', created_at: T3 })],
      [],
    ])
    renderPage(client)

    await waitFor(() => expect(rows()).toHaveLength(2))
    fireEvent.click(screen.getByRole('tab', { name: 'AI 令牌' }))
    expect(rows()).toHaveLength(1)
    expect(within(row()).getByText('search_emails')).toBeTruthy()

    fireEvent.click(screen.getByRole('tab', { name: '全部' }))
    fireEvent.change(screen.getByLabelText('按动作关键词筛选'), { target: { value: 'logout' } })
    await waitFor(() =>
      expect(client.listAuditLogs).toHaveBeenCalledWith({
        limit: AUDIT_PAGE_SIZE,
        offset: undefined,
        action: 'logout',
      }),
    )
    await waitFor(() => expect(rows()).toHaveLength(1))
    expect(within(row()).getByText('退出登录')).toBeTruthy()

    fireEvent.change(screen.getByLabelText('按动作关键词筛选'), { target: { value: '不存在' } })
    expect(await screen.findByText('没有符合当前筛选条件的记录。')).toBeTruthy()
    expect(rows()).toHaveLength(0)
  })

  it('空态提示', async () => {
    renderPage(fakeClient([[]]))
    expect(await screen.findByText('暂无审计记录')).toBeTruthy()
    expect(rows()).toHaveLength(0)
  })

  it('请求失败展示错误与重试', async () => {
    const listAuditLogs = vi
      .fn()
      .mockRejectedValueOnce(new UnifoldApiError('ERR_AGENT_FORBIDDEN_AUDIT_LOG', 'forbidden', 403))
      .mockResolvedValueOnce(page([makeEntry()]))
    renderPage({ listAuditLogs })

    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('当前身份无权查看审计日志')
    fireEvent.click(within(alert).getByText('重试'))
    await waitFor(() => expect(rows()).toHaveLength(1))
  })

  it('页面不出现令牌明文与完整邮件正文', async () => {
    const plaintext = 'gy_pat_ab12cDEFghiJKLmnoPQRstuVWXyz0123456789'
    const body = '这是一封很长的邮件正文，绝不应该出现在审计页面里。'
    renderPage(
      fakeClient([
        [
          agentEntry({
            detail_json: JSON.stringify({
              name: '收件箱助手',
              token_prefix: 'gy_pat_ab12c',
              arguments: { body: '[omitted 42 bytes]' },
            }),
          }),
        ],
      ]),
    )

    const card = (await screen.findByTestId('audit-row')) as HTMLElement
    fireEvent.click(within(card).getByText('展开详情'))
    const text = document.body.textContent ?? ''
    expect(text).not.toContain(plaintext)
    expect(text).not.toContain(body)
    expect(text).toContain('[omitted 42 bytes]')
  })
})
