// @vitest-environment jsdom
import '../testing/resizeObserverStub'
import { UnifoldApiError, type AgentToken, type UnifoldClient } from '@unifold/shared'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AgentTokensPage } from './AgentTokensPage'

const NOW = Date.UTC(2026, 0, 2, 3, 4, 5)
const LATER = Date.UTC(2026, 5, 1, 0, 0, 0)

function makeToken(overrides: Partial<AgentToken> = {}): AgentToken {
  return {
    id: 'tok-1',
    user_id: 'u1',
    name: '收件箱助手',
    token_prefix: 'gy_pat_ab12c',
    permission_level: 'read',
    allowed_account_ids: ['*'],
    require_send_approval: true,
    daily_send_limit: 50,
    expires_at: 0,
    last_used_at: NOW,
    revoked_at: 0,
    created_at: NOW,
    ...overrides,
  }
}

function fakeClient(tokens: AgentToken[]) {
  return {
    listAgentTokens: vi.fn().mockResolvedValue({ tokens }),
    listAccounts: vi.fn().mockResolvedValue({ accounts: [], total: 0 }),
    createAgentToken: vi.fn(),
    revokeAgentToken: vi.fn(),
  }
}

function renderPage(client: ReturnType<typeof fakeClient>) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  render(
    <QueryClientProvider client={queryClient}>
      <AgentTokensPage client={client as unknown as UnifoldClient} />
    </QueryClientProvider>,
  )
}

function rows(): HTMLElement[] {
  return screen.queryAllByTestId('agent-token-row')
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('AgentTokensPage 令牌列表', () => {
  it('渲染前缀掩码、权限徽章、邮箱范围、确认状态与最近使用时间', async () => {
    renderPage(fakeClient([makeToken()]))

    const row = (await screen.findByTestId('agent-token-row')) as HTMLElement
    expect(within(row).getByText('收件箱助手')).toBeTruthy()
    expect(within(row).getByText('gy_pat_ab12c…')).toBeTruthy()
    expect(within(row).getByText('只读')).toBeTruthy()
    expect(within(row).getByText('全部邮箱')).toBeTruthy()
    expect(within(row).getByText('发信需人工确认')).toBeTruthy()
    expect(within(row).getByText(new Date(NOW).toLocaleString('zh-CN', { hour12: false }))).toBeTruthy()
    expect(within(row).getByText('永不过期')).toBeTruthy()
    expect(within(row).queryByText('已吊销')).toBeNull()
  })

  it('邮箱范围显示账号的显示名或地址，找不到的账号才回落到 id', async () => {
    const client = fakeClient([
      makeToken({ id: 'tok-named', allowed_account_ids: ['acc-1', 'acc-2', 'acc-gone'] }),
    ])
    client.listAccounts = vi.fn().mockResolvedValue({
      accounts: [
        { id: 'acc-1', display_name: '工作邮箱', email_address: 'work@acme.example.com' },
        { id: 'acc-2', display_name: '', email_address: 'home@home.example.org' },
      ],
      total: 2,
    })
    renderPage(client)

    const row = (await screen.findByTestId('agent-token-row')) as HTMLElement
    await waitFor(() => expect(within(row).getByText('工作邮箱、home@home.example.org、acc-gone')).toBeTruthy())
    expect(within(row).queryByText(/acc-1/)).toBeNull()
  })

  it('["*"] 显示为全部邮箱，指定邮箱显示邮箱列表，免确认显示每日上限', async () => {
    renderPage(
      fakeClient([
        makeToken({ id: 'tok-all', name: '全部', allowed_account_ids: ['*'] }),
        makeToken({
          id: 'tok-some',
          name: '指定',
          permission_level: 'send',
          allowed_account_ids: ['acc-1', 'acc-2'],
          require_send_approval: false,
          daily_send_limit: 20,
          expires_at: LATER,
          last_used_at: 0,
        }),
      ]),
    )

    await waitFor(() => expect(rows()).toHaveLength(2))
    const [all, some] = rows() as [HTMLElement, HTMLElement]

    expect(within(all).getByText('全部邮箱')).toBeTruthy()
    expect(within(some).getByText('acc-1、acc-2')).toBeTruthy()
    expect(within(some).queryByText('全部邮箱')).toBeNull()
    expect(within(some).getByText('允许发信')).toBeTruthy()
    expect(within(some).getByText('免确认直发 · 每日上限 20 封')).toBeTruthy()
    expect(within(some).getByText('从未使用')).toBeTruthy()
    expect(within(some).getByText(new Date(LATER).toLocaleString('zh-CN', { hour12: false }))).toBeTruthy()
  })

  it('已吊销的令牌带已吊销标识且吊销按钮禁用', async () => {
    renderPage(fakeClient([makeToken({ revoked_at: NOW })]))

    const row = (await screen.findByTestId('agent-token-row')) as HTMLElement
    expect(within(row).getByText('已吊销')).toBeTruthy()
    expect((within(row).getByRole('button', { name: '已失效' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('创建入口可点击并打开创建弹窗', async () => {
    renderPage(fakeClient([makeToken()]))
    await screen.findByTestId('agent-token-row')
    const button = screen.getByRole('button', { name: '创建 AI 令牌' }) as HTMLButtonElement
    expect(button.disabled).toBe(false)
    fireEvent.click(button)
    expect(await screen.findByRole('dialog')).toBeTruthy()
  })
})

describe('AgentTokensPage 一键吊销', () => {
  it('点击吊销先弹二次确认，确认后调用 DELETE /api/v1/agent-tokens/{id} 并标记已吊销', async () => {
    const client = fakeClient([makeToken()])
    client.revokeAgentToken.mockResolvedValue(makeToken({ revoked_at: NOW }))
    client.listAgentTokens
      .mockResolvedValueOnce({ tokens: [makeToken()] })
      .mockResolvedValue({ tokens: [makeToken({ revoked_at: NOW })] })
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    renderPage(client)

    const row = (await screen.findByTestId('agent-token-row')) as HTMLElement
    fireEvent.click(within(row).getByRole('button', { name: '吊销' }))

    expect(confirm).toHaveBeenCalledTimes(1)
    expect(confirm.mock.calls[0]?.[0]).toContain('收件箱助手')
    await waitFor(() => expect(client.revokeAgentToken).toHaveBeenCalledWith('tok-1'))
    expect(await screen.findByText('已吊销「收件箱助手」，该令牌立即失效。')).toBeTruthy()
    await waitFor(() => expect(within(rows()[0] as HTMLElement).getByText('已吊销')).toBeTruthy())
  })

  it('二次确认取消时不发请求', async () => {
    const client = fakeClient([makeToken()])
    vi.spyOn(window, 'confirm').mockReturnValue(false)
    renderPage(client)

    const row = (await screen.findByTestId('agent-token-row')) as HTMLElement
    fireEvent.click(within(row).getByRole('button', { name: '吊销' }))

    expect(client.revokeAgentToken).not.toHaveBeenCalled()
    expect(within(row).queryByText('已吊销')).toBeNull()
  })

  it('吊销失败时提示后端错误且该行保持未吊销', async () => {
    const client = fakeClient([makeToken()])
    client.revokeAgentToken.mockRejectedValue(
      new UnifoldApiError('NOT_FOUND', '令牌不存在', 404),
    )
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    renderPage(client)

    const row = (await screen.findByTestId('agent-token-row')) as HTMLElement
    fireEvent.click(within(row).getByRole('button', { name: '吊销' }))

    expect(await screen.findByRole('alert')).toBeTruthy()
    expect(screen.getByText('令牌不存在')).toBeTruthy()
    expect(within(rows()[0] as HTMLElement).queryByText('已吊销')).toBeNull()
  })
})

describe('AgentTokensPage 加载失败与空态', () => {
  it('加载失败展示错误与重试按钮，重试成功后渲染列表', async () => {
    const client = fakeClient([])
    client.listAgentTokens
      .mockRejectedValueOnce(new UnifoldApiError('INTERNAL', '服务暂时不可用', 500))
      .mockResolvedValueOnce({ tokens: [makeToken()] })
    renderPage(client)

    const alert = await screen.findByRole('alert')
    expect(within(alert).getByText('服务暂时不可用')).toBeTruthy()
    fireEvent.click(within(alert).getByRole('button', { name: '重试' }))

    await waitFor(() => expect(rows()).toHaveLength(1))
    expect(client.listAgentTokens).toHaveBeenCalledTimes(2)
  })

  it('没有令牌时展示空态', async () => {
    renderPage(fakeClient([]))
    expect(await screen.findByText('还没有 AI 令牌')).toBeTruthy()
    expect(rows()).toHaveLength(0)
  })

  it('表头统一不带冒号，最近使用与过期时间分列，操作列表头为「操作」', async () => {
    renderPage(fakeClient([makeToken()]))
    await screen.findByTestId('agent-token-row')
    const headers = screen.getAllByRole('columnheader').map((th) => th.textContent)
    expect(headers).toEqual(['令牌名称', '权限档位', '邮箱范围', '最近使用', '过期时间', '操作'])
    expect(headers.every((text) => !text?.includes('：') && !text?.includes(':'))).toBe(true)
  })

  it('手机窄屏：表格在带 overflow-x-auto 的外框里横向滑动，权限/范围/时间列不换行', async () => {
    renderPage(fakeClient([makeToken()]))
    const row = (await screen.findByTestId('agent-token-row')) as HTMLElement
    const table = row.closest('table') as HTMLTableElement
    expect(table.className).toContain('min-w-[640px]')
    const frame = table.parentElement?.parentElement as HTMLElement
    expect(frame.className).toContain('overflow-x-auto')
    const cells = within(row).getAllByRole('cell')
    for (const index of [1, 2, 3, 4]) {
      expect(cells[index]?.className).toContain('whitespace-nowrap')
    }
    expect(within(row).getByText('只读').className).toContain('whitespace-nowrap')
    expect(within(row).getByText('发信需人工确认').className).toContain('whitespace-nowrap')
  })
})
