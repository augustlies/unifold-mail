// @vitest-environment jsdom
import '../testing/resizeObserverStub'
import type { AgentToken, UnifoldClient } from '@unifold/shared'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { setLocalePreference } from '../appI18n'
import { CreateTokenModal, EXPIRY_CHOICES, PERMISSION_CHOICES } from '../components/CreateTokenModal'
import { SendApprovalFields } from '../components/SendApprovalFields'
import { AgentTokensPage } from './AgentTokensPage'

const CJK = /[\u4e00-\u9fa5]/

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

function fakeClient(tokens: AgentToken[]) {
  return {
    listAgentTokens: vi.fn().mockResolvedValue({ tokens }),
    listAccounts: vi.fn().mockResolvedValue({ accounts: [], total: 0 }),
    createAgentToken: vi.fn(),
    revokeAgentToken: vi.fn().mockResolvedValue(makeToken({ revoked_at: 1 })),
  }
}

function renderPage(client: ReturnType<typeof fakeClient>) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <AgentTokensPage client={client as unknown as UnifoldClient} />
    </QueryClientProvider>,
  )
}

function renderModal() {
  return render(
    <CreateTokenModal open accounts={[]} onClose={() => {}} onSubmit={() => {}} />,
  )
}

function renderApproval(requireApproval: boolean, editable = true) {
  return render(
    <SendApprovalFields
      value={{ requireApproval, dailyLimit: '20' }}
      editable={editable}
      onChange={() => {}}
    />,
  )
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  setLocalePreference('zh-CN')
})

describe('AgentTokensPage 双语化', () => {
  it('zh-CN 下标题、按钮与令牌行显示中文', async () => {
    renderPage(fakeClient([makeToken()]))

    expect(screen.getByRole('heading', { name: 'AI 令牌管理' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '创建 AI 令牌' })).toBeTruthy()
    const row = (await screen.findByTestId('agent-token-row')) as HTMLElement
    expect(within(row).getByText('只读')).toBeTruthy()
    expect(within(row).getByText('全部邮箱')).toBeTruthy()
    expect(within(row).getByText('发信需人工确认')).toBeTruthy()
    expect(within(row).getByText('从未使用')).toBeTruthy()
    expect(within(row).getByText('永不过期')).toBeTruthy()
    expect(within(row).getByRole('button', { name: '吊销' })).toBeTruthy()
  })

  it('en-US 下页面与令牌行显示英文且不再出现中文', async () => {
    setLocalePreference('en-US')
    // 令牌名是用户数据，不参与双语化，这里用英文名以便整页断言无中文。
    const page = renderPage(fakeClient([
      makeToken({ name: 'Inbox digest', permission_level: 'send', require_send_approval: false }),
    ]))
    await screen.findByTestId('agent-token-row')

    expect(screen.getByRole('heading', { name: 'AI tokens' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Create AI token' })).toBeTruthy()
    const row = screen.getByTestId('agent-token-row') as HTMLElement
    expect(within(row).getByText('Can send')).toBeTruthy()
    expect(within(row).getByText('All mailboxes')).toBeTruthy()
    expect(within(row).getByText('Sends without approval · up to 50 per day')).toBeTruthy()
    expect(within(row).getByText('Never used')).toBeTruthy()
    expect(within(row).getByText('Never expires')).toBeTruthy()
    expect(within(row).getByRole('button', { name: 'Revoke' })).toBeTruthy()
    expect(page.container.textContent).not.toMatch(CJK)
  })

  it('en-US 下空态与加载失败提示显示英文', async () => {
    setLocalePreference('en-US')
    const client = fakeClient([])
    client.listAgentTokens.mockRejectedValueOnce(new Error('boom'))
    const page = renderPage(client)

    const alert = await screen.findByRole('alert')
    expect(within(alert).getByText('Network error. Try again later.')).toBeTruthy()
    expect(within(alert).getByRole('button', { name: 'Retry' })).toBeTruthy()
    expect(page.container.textContent).not.toMatch(CJK)
  })

  it('en-US 下吊销二次确认文案取英文词典', async () => {
    setLocalePreference('en-US')
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    renderPage(fakeClient([makeToken()]))

    const row = (await screen.findByTestId('agent-token-row')) as HTMLElement
    fireEvent.click(within(row).getByRole('button', { name: 'Revoke' }))

    expect(confirm).toHaveBeenCalledWith(
      'Revoke “收件箱助手”? Any AI assistant using this token loses access immediately. This cannot be undone.',
    )
  })
})

describe('CreateTokenModal 双语化', () => {
  it('PERMISSION_CHOICES 与 EXPIRY_CHOICES 只存词典 key', () => {
    expect(PERMISSION_CHOICES.map(([value, titleKey, hintKey]) => [value, titleKey, hintKey])).toEqual([
      ['read', 'tokens.permission.read', 'tokens.create.readHint'],
      ['organize', 'tokens.permission.organize', 'tokens.create.organizeHint'],
      ['send', 'tokens.permission.send', 'tokens.create.sendHint'],
    ])
    expect(EXPIRY_CHOICES).toEqual([
      [7, 'tokens.create.expiry7'],
      [30, 'tokens.create.expiry30'],
      [90, 'tokens.create.expiry90'],
      [0, 'tokens.create.expiryNever'],
    ])
    for (const [, titleKey, hintKey] of PERMISSION_CHOICES) {
      expect(titleKey).not.toMatch(CJK)
      expect(hintKey).not.toMatch(CJK)
    }
  })

  it('zh-CN 下弹窗标题、权限档位与过期预设显示中文', () => {
    const page = renderModal()

    expect(screen.getByRole('heading', { name: '创建 AI 令牌' })).toBeTruthy()
    expect(screen.getByRole('radio', { name: /只读/ })).toBeTruthy()
    expect(screen.getByRole('radio', { name: /允许整理/ })).toBeTruthy()
    expect(screen.getByRole('radio', { name: /允许发信/ })).toBeTruthy()
    expect(screen.getByRole('radio', { name: /全部邮箱/ })).toBeTruthy()
    const options = Array.from(page.container.querySelectorAll('option')).map((item) => item.textContent)
    expect(options).toEqual(['7 天后过期', '30 天后过期', '90 天后过期', '永不过期'])
  })

  it('en-US 下弹窗显示英文且不再出现中文', () => {
    setLocalePreference('en-US')
    const page = renderModal()

    expect(screen.getByRole('heading', { name: 'Create AI token' })).toBeTruthy()
    expect(screen.getByRole('radio', { name: /Read only/ })).toBeTruthy()
    expect(screen.getByRole('radio', { name: /Can organize/ })).toBeTruthy()
    expect(screen.getByRole('radio', { name: /Can send/ })).toBeTruthy()
    expect(screen.getByRole('radio', { name: /All mailboxes/ })).toBeTruthy()
    expect(screen.getByLabelText('Token name')).toBeTruthy()
    expect(screen.getByLabelText('Expiration')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Create AI token' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy()
    const options = Array.from(page.container.querySelectorAll('option')).map((item) => item.textContent)
    expect(options).toEqual([
      'Expires in 7 days', 'Expires in 30 days', 'Expires in 90 days', 'Never expires',
    ])
    expect(page.container.textContent).not.toMatch(CJK)
  })

  it('en-US 下切到指定邮箱且没有账号时提示英文', () => {
    setLocalePreference('en-US')
    renderModal()

    fireEvent.click(screen.getByRole('radio', { name: /Selected mailboxes/ }))

    expect(screen.getByText('No mailboxes yet. Choose “All mailboxes” for now.')).toBeTruthy()
  })

  it('en-US 下校验提示取英文词典', () => {
    setLocalePreference('en-US')
    renderModal()

    fireEvent.click(screen.getByRole('button', { name: 'Create AI token' }))

    expect(screen.getByText('Enter a token name so you can recognize it later.')).toBeTruthy()
    expect(screen.getByText('Choose a permission level.')).toBeTruthy()
  })
})

describe('SendApprovalFields 双语化', () => {
  it('zh-CN 下区块标题与说明显示中文', () => {
    renderApproval(true)

    expect(screen.getByText('AI 发信确认')).toBeTruthy()
    expect(screen.getByText('AI 发信需人工确认（推荐）')).toBeTruthy()
    expect(screen.getByText('AI 每次发信都会等你点批准。')).toBeTruthy()
  })

  it('en-US 下区块标题、每日上限与置灰说明显示英文', () => {
    setLocalePreference('en-US')
    const page = renderApproval(false, false)

    expect(screen.getByText('AI send approval')).toBeTruthy()
    expect(screen.getByText('Require my approval for AI sends (recommended)')).toBeTruthy()
    expect(screen.getByLabelText('Daily send limit')).toBeTruthy()
    expect(screen.getByText('Without approval, at most 20 messages per day. Extra sends are blocked.'))
      .toBeTruthy()
    expect(screen.getByText(/Send approval applies only to the “Can send” level/)).toBeTruthy()
    expect(page.container.textContent).not.toMatch(CJK)
  })

  it('en-US 下关闭人工确认的二次确认文案取英文词典', () => {
    setLocalePreference('en-US')
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    renderApproval(true)

    fireEvent.click(screen.getByRole('checkbox'))

    expect(confirm).toHaveBeenCalledWith(
      'Without approval, the AI assistant can send mail directly, limited only by the daily cap. Turn approval off?',
    )
  })

  it('切换语言后重新渲染即取新语言文案', () => {
    const page = renderApproval(true)
    expect(screen.getByText('AI 发信确认')).toBeTruthy()

    setLocalePreference('en-US')
    page.rerender(
      <SendApprovalFields value={{ requireApproval: true, dailyLimit: '20' }} editable onChange={() => {}} />,
    )

    expect(screen.getByText('AI send approval')).toBeTruthy()
    expect(screen.queryByText('AI 发信确认')).toBeNull()
  })
})
