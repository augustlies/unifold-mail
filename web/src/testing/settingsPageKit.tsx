import { UnifoldClient } from '@unifold/shared'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import { vi } from 'vitest'
// 先初始化 i18n 资源（App.tsx 在真实运行时负责）。
import '../appI18n'
import type { NewMailNotifications } from '../hooks/useNewMailNotifications'
import { SecuritySettingsPage } from '../pages/SecuritySettingsPage'

export type Reply = { status: number; body: unknown }

export const ok = (data: unknown): Reply => ({ status: 200, body: { data, error: null } })

export const ACCOUNTS = 'GET /api/v1/accounts'
export const AI_SETTINGS = 'GET /api/v1/ai/settings'
export const PREFERENCES = 'GET /api/v1/preferences'
export const SENDER_RULES = 'GET /api/v1/sender-rules'
export const TOKENS = 'GET /api/v1/agent-tokens'
export const PENDING_COUNT = 'GET /api/v1/approvals?status=pending&limit=200'

const emptyGroup = { configured: false, provider: '', preset: '', base_url: '', model: '', key_hint: '' }

/** 设置页加载时只请求这些（行右侧的当前值与语言偏好）；审计日志、令牌页的邮箱白名单等只在打开对话框时请求。 */
export const PAGE_ROUTES: Record<string, Reply[]> = {
  [ACCOUNTS]: [ok({ accounts: [], total: 2 })],
  [AI_SETTINGS]: [
    ok({
      classify: { ...emptyGroup, configured: true, provider: 'openai', model: 'gpt-4o-mini' },
      translate: emptyGroup,
      classify_enabled: true,
      daily_limit: 0,
      used_today: 3,
    }),
  ],
  [PREFERENCES]: [ok({ locale: 'zh-CN', sidebar_order: { views: [], accounts: [] } })],
  [SENDER_RULES]: [ok({ rules: [] })],
  [TOKENS]: [ok({ tokens: [] })],
  [PENDING_COUNT]: [ok({ approvals: [] })],
}

/** 按「方法 路径?查询」排队回复；队里只剩一个时重复使用，未登记的请求直接失败。 */
export function fakeServer(routes: Record<string, Reply[]> = {}) {
  const all = { ...PAGE_ROUTES, ...routes }
  const calls: string[] = []
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://localhost')
    const key = `${init?.method ?? 'GET'} ${url.pathname}${url.search}`
    calls.push(key)
    const queue = all[key]
    if (!queue || queue.length === 0) throw new Error(`unexpected request ${key}`)
    const reply = (queue.length > 1 ? queue.shift() : queue[0]) as Reply
    return new Response(JSON.stringify(reply.body), {
      status: reply.status,
      headers: { 'Content-Type': 'application/json' },
    })
  })
  const client = new UnifoldClient({ fetch: fetch as typeof globalThis.fetch })
  vi.spyOn(client, 'subscribeEvents').mockImplementation((_onEvent, options) => {
    options?.onOpen?.()
    return { close: vi.fn(), active: true }
  })
  return { client, calls }
}

export function renderSettings(client: UnifoldClient, notifications?: NewMailNotifications) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  const onSignOut = vi.fn().mockResolvedValue(undefined)
  const view = render(
    <QueryClientProvider client={queryClient}>
      <SecuritySettingsPage client={client} username="admin" onSignOut={onSignOut} notifications={notifications} />
    </QueryClientProvider>,
  )
  return { ...view, onSignOut }
}

/** 页面加载请求之外的调用（令牌/审批/审计等只在打开对话框时才发）。 */
export function extraCalls(calls: string[]): string[] {
  return calls.filter((call) => !(call in PAGE_ROUTES))
}

export const APPROVALS = 'GET /api/v1/approvals?status=pending&limit=20'
export const AUDIT = 'GET /api/v1/audit-logs?limit=20'

/** 对话框里的列表请求：令牌、审批、审计都回空列表。 */
export const LIST_ROUTES: Record<string, Reply[]> = {
  [TOKENS]: [ok({ tokens: [] })],
  [APPROVALS]: [ok({ approvals: [] })],
  [AUDIT]: [ok({ audit_logs: [], limit: 20, offset: 0 })],
}

/** AI 两个对话框（分类 / 翻译模型）与发件人规则用到的客户端方法，直接打桩成空数据。 */
export function stubAIClient(client: UnifoldClient) {
  vi.spyOn(client, 'listAIProfiles').mockImplementation(async (group) => ({ group, active_id: '', profiles: [] }))
  vi.spyOn(client, 'getAICatalog').mockResolvedValue({
    source: 'models.dev', license: 'MIT', generated_at: '2026-01-01T00:00:00Z', providers: [],
  } as unknown as Awaited<ReturnType<UnifoldClient['getAICatalog']>>)
  vi.spyOn(client, 'getAIReclassify').mockResolvedValue({ status: 'none' } as unknown as Awaited<
    ReturnType<UnifoldClient['getAIReclassify']>
  >)
  vi.spyOn(client, 'estimateAIReclassify').mockResolvedValue({
    range: '7d', messages: 0, calls: 0, remaining_today: 0, daily_limit: 0, days_needed: 0,
  } as unknown as Awaited<ReturnType<UnifoldClient['estimateAIReclassify']>>)
  vi.spyOn(client, 'listSenderRules').mockResolvedValue([])
}
