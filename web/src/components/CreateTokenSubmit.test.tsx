// @vitest-environment jsdom
import '../testing/resizeObserverStub'
import {
  UnifoldApiError, type Account, type AgentToken, type CreateAgentTokenInput,
  type CreateAgentTokenResult, type UnifoldClient,
} from '@unifold/shared'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CreateTokenModal } from './CreateTokenModal'
import { AgentTokensPage } from '../pages/AgentTokensPage'

const PLAINTEXT = 'gy_pat_ab12cdefghijklmnopqrstuvwxyz012345'

function makeAccount(id: string, email: string): Account {
  return {
    id,
    user_id: 'u1',
    email_address: email,
    display_name: email,
    color: '#3B82F6',
    provider_code: 'custom',
    auth_type: 'password',
    imap_host: 'imap.example.com',
    imap_port: 993,
    imap_security: 'tls',
    imap_username: email,
    send_imap_id: false,
    receive_only: false,
    smtp_host: 'smtp.example.com',
    smtp_port: 465,
    smtp_security: 'tls',
    smtp_username: email,
    key_version: 1,
    sync_days: 30,
    sync_enabled: true,
    status: 'active',
    last_error: '',
    last_synced_at: 0,
    created_at: 0,
    updated_at: 0,
  }
}

const ACCOUNTS = [makeAccount('acc-1', 'me@163.com')]

function makeToken(overrides: Partial<AgentToken> = {}): AgentToken {
  return {
    id: 'tok-1',
    user_id: 'u1',
    name: '发信助手',
    token_prefix: 'gy_pat_ab12c',
    permission_level: 'send',
    allowed_account_ids: ['*'],
    require_send_approval: false,
    daily_send_limit: 20,
    expires_at: 0,
    last_used_at: 0,
    revoked_at: 0,
    created_at: 0,
    ...overrides,
  }
}

function renderModal(overrides: { submitting?: boolean; submitError?: string | null } = {}) {
  const onSubmit = vi.fn<(values: CreateAgentTokenInput) => void>()
  render(
    <CreateTokenModal
      open
      accounts={ACCOUNTS}
      onClose={vi.fn()}
      submitting={overrides.submitting}
      submitError={overrides.submitError}
      onSubmit={onSubmit}
    />,
  )
  return { onSubmit }
}

function fillName(value = '发信助手') {
  fireEvent.change(screen.getByLabelText('令牌名称'), { target: { value } })
}

function choosePermission(title: string) {
  fireEvent.click(screen.getByRole('radio', { name: new RegExp(title) }))
}

function approvalCheckbox(): HTMLButtonElement {
  return screen.getByRole('checkbox', { name: /AI 发信需人工确认/ }) as HTMLButtonElement
}

/** 发信确认改用 shadcn Checkbox（role=checkbox 的按钮），勾选状态读 aria-checked。 */
function approvalChecked(): boolean {
  return approvalCheckbox().getAttribute('aria-checked') === 'true'
}

function submit() {
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '创建 AI 令牌' }))
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('SendApprovalFields 发信确认区块', () => {
  it('默认开启人工确认，且不展示每日上限输入', () => {
    renderModal()
    expect(approvalChecked()).toBe(true)
    expect(screen.getByText('AI 每次发信都会等你点批准。')).toBeTruthy()
    expect(screen.queryByLabelText('每日发信上限')).toBeNull()
  })

  it('关闭人工确认需二次确认，确认后展示每日上限输入（默认 20）', () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    renderModal()
    choosePermission('允许发信')
    fireEvent.click(approvalCheckbox())

    expect(confirm).toHaveBeenCalledTimes(1)
    expect(confirm.mock.calls[0]?.[0]).toContain('直接发信')
    expect(approvalChecked()).toBe(false)
    const limit = screen.getByLabelText('每日发信上限') as HTMLInputElement
    expect(limit.value).toBe('20')
    expect(screen.getByText(/超额自动拦截/)).toBeTruthy()
  })

  it('免确认风险配置整块用琥珀浅釉框提醒，人工确认区是内凹暖釉槽', () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    renderModal()
    choosePermission('允许发信')

    const checkbox = approvalCheckbox()
    const fieldset = checkbox.closest('fieldset') as HTMLFieldSetElement
    expect(fieldset.className).toContain('bg-muted/40')
    expect(fieldset.className).toContain('border-porcelain-rim/70')

    fireEvent.click(checkbox)
    const limit = screen.getByLabelText('每日发信上限')
    const riskBox = limit.closest('div') as HTMLElement
    expect(riskBox.className).toContain('bg-warning-soft')
    expect(riskBox.className).toContain('border-warning/35')
    expect(within(riskBox).getByText(/超额自动拦截/).className).toContain('text-muted-foreground')
  })

  it('风险二次确认取消时保持人工确认开启', () => {
    vi.spyOn(window, 'confirm').mockReturnValue(false)
    renderModal()
    choosePermission('允许发信')
    fireEvent.click(approvalCheckbox())

    expect(approvalChecked()).toBe(true)
    expect(screen.queryByLabelText('每日发信上限')).toBeNull()
  })

  it('非 send 档位时区块置灰并说明原因', () => {
    renderModal()
    choosePermission('只读')
    expect(approvalCheckbox().disabled).toBe(true)
    expect(screen.getByText(/只有「允许发信」档位才需要设置发信确认/)).toBeTruthy()
  })

  it('每日上限为 0、负数、空或小数时被拦截且不回调', () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    const { onSubmit } = renderModal()
    fillName()
    choosePermission('允许发信')
    fireEvent.click(approvalCheckbox())

    for (const bad of ['0', '-3', '', '2.5']) {
      fireEvent.change(screen.getByLabelText('每日发信上限'), { target: { value: bad } })
      submit()
      expect(screen.getByText('每日上限必须是 1 到 500 之间的整数。')).toBeTruthy()
    }
    expect(onSubmit).not.toHaveBeenCalled()
  })
})

describe('CreateTokenModal 提交请求体', () => {
  it('人工确认开启时请求体带 require_send_approval 且不带每日上限', () => {
    const { onSubmit } = renderModal()
    fillName('  发信助手  ')
    choosePermission('允许发信')
    submit()

    expect(onSubmit).toHaveBeenCalledTimes(1)
    expect(onSubmit.mock.calls[0]?.[0]).toEqual({
      name: '发信助手',
      permission_level: 'send',
      allowed_account_ids: ['*'],
      require_send_approval: true,
      daily_send_limit: undefined,
      expires_at: expect.any(Number),
    })
  })

  it('免确认直发时请求体带关闭标记与填写的每日上限', () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    const { onSubmit } = renderModal()
    fillName()
    choosePermission('允许发信')
    fireEvent.click(approvalCheckbox())
    fireEvent.change(screen.getByLabelText('每日发信上限'), { target: { value: '35' } })
    submit()

    const body = onSubmit.mock.calls[0]?.[0]
    expect(body?.require_send_approval).toBe(false)
    expect(body?.daily_send_limit).toBe(35)
  })

  it('提交中禁用按钮防重复提交', () => {
    renderModal({ submitting: true })
    const button = screen.getByRole('button', { name: '正在创建…' }) as HTMLButtonElement
    expect(button.disabled).toBe(true)
    expect((screen.getByRole('button', { name: '取消' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('提交失败时展示后端错误并保留已填内容', () => {
    renderModal({ submitError: '令牌名称已存在' })
    expect(screen.getByText('令牌名称已存在')).toBeTruthy()
    expect((screen.getByLabelText('令牌名称') as HTMLInputElement).value).toBe('')
  })
})

function fakeClient() {
  return {
    listAgentTokens: vi.fn().mockResolvedValue({ tokens: [makeToken()] }),
    listAccounts: vi.fn().mockResolvedValue({ accounts: ACCOUNTS, total: 1 }),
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

describe('AgentTokensPage 创建入口', () => {
  it('点击创建按钮打开弹窗，提交成功后弹出接入弹窗并刷新列表', async () => {
    const client = fakeClient()
    const created: CreateAgentTokenResult = { ...makeToken({ id: 'tok-new' }), token: PLAINTEXT }
    client.createAgentToken.mockResolvedValue(created)
    renderPage(client)

    await screen.findByTestId('agent-token-row')
    fireEvent.click(screen.getByRole('button', { name: '创建 AI 令牌' }))
    expect(await screen.findByRole('dialog')).toBeTruthy()

    fillName('新助手')
    choosePermission('允许发信')
    submit()

    await waitFor(() => expect(client.createAgentToken).toHaveBeenCalledTimes(1))
    expect(client.createAgentToken.mock.calls[0]?.[0]).toMatchObject({
      name: '新助手',
      permission_level: 'send',
      require_send_approval: true,
    })
    // 一次性明文改由 M4-T07d 的接入弹窗展示（创建表单已关闭）。
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByTestId('mcp-token-plaintext').textContent).toBe(PLAINTEXT)
    expect(screen.getAllByText(PLAINTEXT)).toHaveLength(1)
    expect(screen.queryByLabelText('令牌名称')).toBeNull()
    await waitFor(() => expect(client.listAgentTokens).toHaveBeenCalledTimes(2))
  })

  it('创建失败时弹窗保留并提示后端错误', async () => {
    const client = fakeClient()
    client.createAgentToken.mockRejectedValue(
      new UnifoldApiError('INVALID_REQUEST', '令牌名称不能为空', 400),
    )
    renderPage(client)

    await screen.findByTestId('agent-token-row')
    fireEvent.click(screen.getByRole('button', { name: '创建 AI 令牌' }))
    await screen.findByRole('dialog')
    fillName('新助手')
    choosePermission('只读')
    submit()

    const dialog = await screen.findByRole('dialog')
    await waitFor(() => expect(within(dialog).getByText('令牌名称不能为空')).toBeTruthy())
    expect((within(dialog).getByLabelText('令牌名称') as HTMLInputElement).value).toBe('新助手')
  })
})
