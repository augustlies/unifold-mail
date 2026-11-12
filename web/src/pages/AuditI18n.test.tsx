// @vitest-environment jsdom
import { UnifoldApiError, type AuditLogEntry, type UnifoldClient } from '@unifold/shared'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { setLocalePreference } from '../appI18n'
import { AUDIT_ACTOR_FILTERS, AUDIT_PAGE_SIZE, AuditLogsPage } from './AuditLogsPage'

const CJK = /[\u4e00-\u9fa5]/
const T1 = Date.UTC(2026, 0, 2, 3, 4, 5)
const T2 = Date.UTC(2026, 0, 2, 4, 5, 6)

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
    detail_json: JSON.stringify({ name: 'Inbox assistant', token_prefix: 'gy_pat_ab12c' }),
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

function row(index = 0): HTMLElement {
  const found = rows()[index]
  if (!found) throw new Error(`audit row ${index} is missing`)
  return found
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  setLocalePreference('zh-CN')
})

describe('AuditLogsPage 双语化', () => {
  it('执行者筛选项只存词典 key', () => {
    expect(AUDIT_ACTOR_FILTERS).toEqual([
      { value: 'all', labelKey: 'audit.actor.all' },
      { value: 'user', labelKey: 'audit.actor.user' },
      { value: 'agent_token', labelKey: 'audit.actor.agent_token' },
    ])
  })

  it('英文界面下页面文案、执行者类型与动作名全部取英文', async () => {
    setLocalePreference('en-US')
    renderPage(fakeClient([[agentEntry(), makeEntry({ id: 3, action: 'auth.logout', created_at: T2 })]]))

    expect(await screen.findByText('Security audit log')).toBeTruthy()
    expect(screen.getByText(/Parameter summaries are redacted/)).toBeTruthy()
    expect(screen.getByRole('tab', { name: 'All' })).toBeTruthy()
    expect(screen.getByRole('tab', { name: 'AI token' })).toBeTruthy()
    expect(screen.getByLabelText('Filter by action keyword')).toBeTruthy()

    await waitFor(() => expect(rows()).toHaveLength(2))
    expect(within(row(0)).getByTestId('audit-actor').textContent).toBe('AI token')
    expect(within(row(0)).getByText('Search mail')).toBeTruthy()
    expect(within(row(0)).getByText('Actor:')).toBeTruthy()
    expect(within(row(0)).getByText('Target:')).toBeTruthy()
    expect(within(row(0)).getByText('IP address:')).toBeTruthy()
    expect(within(row(1)).getByTestId('audit-actor').textContent).toBe('Human')
    expect(within(row(1)).getByText('Sign out')).toBeTruthy()

    fireEvent.click(within(row(0)).getByText('Show parameter summary'))
    expect(within(row(0)).getByTestId('audit-detail')).toBeTruthy()
    fireEvent.click(within(row(0)).getByText('Hide parameter summary'))
    expect(within(row(0)).queryByTestId('audit-detail')).toBeNull()

    expect(document.body.textContent).not.toMatch(CJK)
  })

  it('英文界面下空态、无匹配与加载更多文案取英文', async () => {
    setLocalePreference('en-US')
    renderPage(fakeClient([[]]))
    expect(await screen.findByText('No audit records yet')).toBeTruthy()
    expect(screen.getByText(/Records appear here after sign-ins/)).toBeTruthy()
    expect(document.body.textContent).not.toMatch(CJK)
  })

  it('英文界面下筛选无结果与「加载更多」取英文', async () => {
    setLocalePreference('en-US')
    const first = Array.from({ length: AUDIT_PAGE_SIZE }, (_, i) =>
      makeEntry({ id: i + 1, created_at: T1 + i }),
    )
    const client = fakeClient([first, [makeEntry({ id: 99, action: 'auth.logout', created_at: T2 })]])
    renderPage(client)

    await waitFor(() => expect(rows()).toHaveLength(AUDIT_PAGE_SIZE))
    expect(screen.getByText(`${AUDIT_PAGE_SIZE} loaded`)).toBeTruthy()
    fireEvent.click(screen.getByText('Load more'))
    await waitFor(() => expect(rows()).toHaveLength(AUDIT_PAGE_SIZE + 1))
    expect(screen.getByText(`${AUDIT_PAGE_SIZE + 1} loaded`)).toBeTruthy()

    fireEvent.change(screen.getByLabelText('Filter by action keyword'), {
      target: { value: 'no-such-action' },
    })
    expect(screen.getByText('No records match the current filters.')).toBeTruthy()
    expect(document.body.textContent).not.toMatch(CJK)
  })

  it('英文界面下请求失败提示与重试按钮取英文', async () => {
    setLocalePreference('en-US')
    const listAuditLogs = vi
      .fn()
      .mockRejectedValueOnce(new UnifoldApiError('ERR_AGENT_FORBIDDEN_AUDIT_LOG', 'forbidden', 403))
      .mockResolvedValueOnce(page([makeEntry()]))
    renderPage({ listAuditLogs })

    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('may not view the audit log')
    fireEvent.click(within(alert).getByText('Retry'))
    await waitFor(() => expect(rows()).toHaveLength(1))
  })

  it('切回中文后恢复中文文案', async () => {
    setLocalePreference('en-US')
    renderPage(fakeClient([[makeEntry()]]))
    expect(await screen.findByText('Security audit log')).toBeTruthy()
    cleanup()

    setLocalePreference('zh-CN')
    renderPage(fakeClient([[makeEntry()]]))
    expect(await screen.findByText('安全审计日志')).toBeTruthy()
    expect(screen.getByRole('tab', { name: '全部' })).toBeTruthy()
  })
})
