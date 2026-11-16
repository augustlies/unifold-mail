// @vitest-environment jsdom
import '../testing/resizeObserverStub'
import type { AgentToken, CreateAgentTokenResult, UnifoldClient } from '@unifold/shared'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AgentTokensPage } from './AgentTokensPage'

const PLAINTEXT = 'gy_pat_ab12cdefghijklmnopqrstuvwxyz012345'

// 旧版前缀拆开书写：全仓检索该前缀必须零命中（M8-P18 已物理删除 desktop-v7.css）。
const LEGACY_V7 = 'v' + '7-'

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
    last_used_at: 0,
    revoked_at: 0,
    created_at: 0,
    ...overrides,
  }
}

function fakeClient() {
  return {
    listAgentTokens: vi.fn().mockResolvedValue({ tokens: [makeToken()] }),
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

function stubClipboard() {
  const writeText = vi.fn().mockResolvedValue(undefined)
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
  return writeText
}

/** 走完创建表单：填名称、选只读档位、提交。 */
async function createToken() {
  fireEvent.click(screen.getByRole('button', { name: '创建 AI 令牌' }))
  await screen.findByRole('dialog')
  fireEvent.change(screen.getByLabelText('令牌名称'), { target: { value: '新助手' } })
  fireEvent.click(screen.getByRole('radio', { name: /只读/ }))
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '创建 AI 令牌' }))
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  Reflect.deleteProperty(navigator, 'clipboard')
})

describe('AgentTokensPage 创建后接入流程', () => {
  it('创建成功后自动弹出片段弹窗，展示一次性明文与配置片段', async () => {
    const client = fakeClient()
    const created: CreateAgentTokenResult = { ...makeToken({ id: 'tok-new' }), token: PLAINTEXT }
    client.createAgentToken.mockResolvedValue(created)
    renderPage(client)

    await screen.findByTestId('agent-token-row')
    await createToken()

    await waitFor(() => expect(client.createAgentToken).toHaveBeenCalledTimes(1))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('接入 AI 助手')).toBeTruthy()
    expect(within(dialog).getByTestId('mcp-token-plaintext').textContent).toBe(PLAINTEXT)
    expect(within(dialog).getByText('只显示一次：关闭后无法再次查看，请立即复制保存')).toBeTruthy()

    const instructions = within(dialog).getByTestId('mcp-setup-instructions').textContent ?? ''
    expect(instructions).toContain('/mcp')
    expect(instructions).toContain('/mcp/sse')
    expect(instructions).toContain('Authorization: Bearer ${UNIFOLD_TOKEN}')
    expect(instructions).not.toContain(PLAINTEXT)

    // 创建表单已关闭，列表已刷新。
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    await waitFor(() => expect(client.listAgentTokens).toHaveBeenCalledTimes(2))
  })

  it('弹窗内可复制令牌，关闭二次确认后弹窗消失且明文不再出现', async () => {
    const writeText = stubClipboard()
    const client = fakeClient()
    client.createAgentToken.mockResolvedValue({ ...makeToken({ id: 'tok-new' }), token: PLAINTEXT })
    renderPage(client)

    await screen.findByTestId('agent-token-row')
    await createToken()

    // 创建表单先关闭，接入弹窗随后挂载，故等明文出现后再取弹窗。
    await screen.findByTestId('mcp-token-plaintext')
    const dialog = screen.getByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: '复制令牌' }))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(PLAINTEXT))

    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    fireEvent.click(within(dialog).getByRole('button', { name: '我已保存，关闭' }))
    expect(confirm).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.queryByText(PLAINTEXT)).toBeNull()
  })

  it('关闭二次确认取消时弹窗保留，明文仍可查看', async () => {
    const client = fakeClient()
    client.createAgentToken.mockResolvedValue({ ...makeToken({ id: 'tok-new' }), token: PLAINTEXT })
    renderPage(client)

    await screen.findByTestId('agent-token-row')
    await createToken()

    const dialog = await screen.findByRole('dialog')
    vi.spyOn(window, 'confirm').mockReturnValue(false)
    fireEvent.click(within(dialog).getByRole('button', { name: '关闭' }))

    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(screen.getByTestId('mcp-token-plaintext').textContent).toBe(PLAINTEXT)
  })
})

describe('AgentTokensPage 白瓷外观', () => {
  it('令牌表格包在圆润白瓷容器里，页头创建用深钴蓝、行内吊销用钧红描边按钮', async () => {
    const client = fakeClient()
    const created: CreateAgentTokenResult = { ...makeToken({ id: 'tok-new' }), token: PLAINTEXT }
    client.createAgentToken.mockResolvedValue(created)
    renderPage(client)

    const row = await screen.findByTestId('agent-token-row')
    const table = row.closest('table') as HTMLTableElement
    const frame = table.parentElement?.parentElement as HTMLElement
    expect(frame.className).toContain('rounded-card')
    expect(frame.className).toContain('bg-card')
    expect(frame.className).toContain('shadow-porcelain')

    const create = screen.getByRole('button', { name: '创建 AI 令牌' })
    expect(create.className).toContain('bg-primary')
    expect(create.className).toContain('shadow-cobalt')

    const revoke = within(row).getByRole('button', { name: '吊销' })
    expect(revoke.className).toContain('shadow-porcelain-btn')
    expect(revoke.className).toContain('text-destructive')
    expect(revoke.className).not.toContain('bg-primary')
    expect(document.body.innerHTML).not.toMatch(new RegExp(`\\b${LEGACY_V7}`))
  })

  it('创建弹窗是厚边白瓷面板，权限可选片选中后抬升，提交用深钴蓝主按钮', async () => {
    renderPage(fakeClient())
    await screen.findByTestId('agent-token-row')

    fireEvent.click(screen.getByRole('button', { name: '创建 AI 令牌' }))
    const dialog = await screen.findByRole('dialog')
    expect(dialog.className).toContain('rounded-slab')
    expect(dialog.className).toContain('shadow-porcelain-float')
    expect(dialog.className).not.toContain(`${LEGACY_V7}dialog`)

    const readChoice = screen.getByRole('radio', { name: /只读/ }).closest('label') as HTMLElement
    expect(readChoice.className).toContain('bg-muted/35')
    fireEvent.click(screen.getByRole('radio', { name: /只读/ }))
    expect(readChoice.className).toContain('bg-porcelain-raised')
    expect(readChoice.className).toContain('shadow-porcelain-btn')

    const submit = within(dialog).getByRole('button', { name: '创建 AI 令牌' })
    expect(submit.className).toContain('bg-primary')
    expect(submit.className).toContain('shadow-cobalt')
    expect(within(dialog).getByRole('button', { name: '取消' }).className)
      .toContain('shadow-porcelain-btn')
  })
})
