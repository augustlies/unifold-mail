// @vitest-environment jsdom
import type { Account, DiscoveryConfig, UnifoldClient } from '@unifold/shared'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { setLocalePreference } from '../appI18n'
import { AccountsPage } from './AccountsPage'

const NOW = 1_760_000_000
const CJK = /[\u4e00-\u9fa5]/

function account(id: string, email: string): Account {
  return {
    id, user_id: 'u1', email_address: email, display_name: email, color: '#3B82F6',
    provider_code: 'netease', auth_type: 'password', imap_host: 'imap.163.com', imap_port: 993,
    imap_security: 'tls', imap_username: email, send_imap_id: true, receive_only: true,
    smtp_host: '', smtp_port: 465, smtp_security: 'tls', smtp_username: '', key_version: 1,
    sync_days: 30, sync_enabled: true, status: 'auth_error', last_error: '', last_synced_at: NOW,
    created_at: NOW, updated_at: NOW,
  }
}

function discovery(overrides: Partial<DiscoveryConfig['guide']> = {}): DiscoveryConfig {
  return {
    email_address: 'someone@163.com',
    domain: '163.com',
    provider_code: 'netease',
    source: 'builtin',
    imap: { host: 'imap.163.com', port: 993, security: 'tls' },
    smtp: { host: 'smtp.163.com', port: 465, security: 'tls' },
    send_imap_id: true,
    guide: {
      title_zh: '网易邮箱：如何开启 IMAP 并获取授权码',
      steps_zh: ['登录网页版邮箱', '在设置中开启 IMAP/SMTP 服务', '生成授权码并填入此处'],
      title_en: 'NetEase: enable IMAP and get an app password',
      steps_en: ['Sign in to the web mailbox', 'Enable IMAP/SMTP', 'Generate an app password'],
      ...overrides,
    },
  }
}

function fakeClient(accounts: Account[] = [], config: DiscoveryConfig = discovery()) {
  return {
    listAccounts: vi.fn().mockResolvedValue({ accounts, total: accounts.length }),
    autodiscover: vi.fn().mockResolvedValue(config),
    testConnection: vi.fn(),
    createAccount: vi.fn(),
    updateAccount: vi.fn(),
    deleteAccount: vi.fn(),
  }
}

type FakeClient = ReturnType<typeof fakeClient>

function renderPage(client: FakeClient) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <AccountsPage
        client={client as unknown as UnifoldClient}
        username="admin"
        onSignOut={async () => {}}
      />
    </QueryClientProvider>,
  )
}

/** 打开向导并提交一个 163 邮箱，等自动发现把服务器写进表单。 */
async function openWizard(): Promise<void> {
  fireEvent.click(screen.getByRole('button', { name: /Add mailbox|添加邮箱/ }))
  fireEvent.change(screen.getByLabelText(/Email address|邮箱地址/), {
    target: { value: 'someone@163.com' },
  })
  fireEvent.click(screen.getByRole('button', { name: /^Next$|^下一步$/ }))
  await screen.findByDisplayValue('imap.163.com')
}

afterEach(() => {
  cleanup()
  setLocalePreference('zh-CN')
})

describe('AccountsPage / AddAccountModal / AddAccountModalStep3 双语化', () => {
  it('zh-CN 下账号列表与向导显示中文文案', async () => {
    const client = fakeClient([account('acc-1', 'someone@163.com')])
    const page = renderPage(client)

    expect(await screen.findByText('已绑定 1 个邮箱')).toBeTruthy()
    expect(screen.getByText('邮箱账号')).toBeTruthy()
    expect(screen.getByText('网易邮箱')).toBeTruthy()
    expect(screen.getByText('授权失效')).toBeTruthy()
    expect(screen.getByText('只收不发')).toBeTruthy()
    expect(screen.getByText('imap.163.com:993 · 同步 最近 30 天')).toBeTruthy()
    expect(screen.getByRole('button', { name: '编辑' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '删除' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '退出登录' })).toBeTruthy()

    await openWizard()
    expect(screen.getByRole('heading', { name: '添加邮箱' })).toBeTruthy()
    expect(screen.getByRole('list', { name: '向导步骤' })).toBeTruthy()
    expect(screen.getByText('1. 输入邮箱')).toBeTruthy()
    expect(screen.getByText('识别方式：内置服务商库 · 登录时自动发送 IMAP ID（网易邮箱必需）')).toBeTruthy()
    expect(screen.getByText('网易邮箱：如何开启 IMAP 并获取授权码')).toBeTruthy()
    expect(screen.getByText('生成授权码并填入此处')).toBeTruthy()
    expect(screen.getByText('高级设置')).toBeTruthy()
    expect(page.container.textContent).toMatch(CJK)
  })

  it('en-US 下账号列表与向导显示英文文案且不再出现中文', async () => {
    setLocalePreference('en-US')
    const client = fakeClient([account('acc-1', 'someone@163.com')])
    const page = renderPage(client)

    expect(await screen.findByText('1 mailboxes linked')).toBeTruthy()
    expect(screen.getByText('Email accounts')).toBeTruthy()
    expect(screen.getByText('NetEase Mail')).toBeTruthy()
    expect(screen.getByText('Authorization expired')).toBeTruthy()
    expect(screen.getByText('Receive only')).toBeTruthy()
    expect(screen.getByText('imap.163.com:993 · Sync Last 30 days')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Edit' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Delete' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeTruthy()

    await openWizard()
    expect(screen.getByRole('heading', { name: 'Add mailbox' })).toBeTruthy()
    expect(screen.getByRole('list', { name: 'Wizard steps' })).toBeTruthy()
    expect(screen.getByText('1. Enter address')).toBeTruthy()
    expect(screen.getByText('Detected via: Built-in provider list · IMAP ID is sent on login (required by NetEase Mail)'))
      .toBeTruthy()
    expect(screen.getByText('NetEase: enable IMAP and get an app password')).toBeTruthy()
    expect(screen.getByText('Generate an app password')).toBeTruthy()
    expect(screen.getByText('Advanced settings')).toBeTruthy()
    // 服务商图标字符（网/企/邮）是品牌标记；高级设置里的服务器字段属 M5-T03j 范围。
    const wizard = screen.getByRole('dialog')
    expect(wizard.querySelector('summary')?.textContent).toBe('Advanced settings')
    const visible = (page.container.textContent ?? '').replace(/[网企邮阿]/g, '')
    const ownScope = visible.replace(/IMAP 主机|IMAP 端口|IMAP 加密方式|IMAP 用户名|SMTP 主机|SMTP 端口|SMTP 加密方式|SMTP 用户名/g, '')
      .replace(/SSL\/TLS（推荐）|不加密/g, '')
    expect(ownScope).not.toMatch(CJK)
    expect(screen.getByRole('button', { name: 'Next' })).toBeTruthy()
  })

  it('en-US 下指南英文缺失时回退中文', async () => {
    setLocalePreference('en-US')
    renderPage(fakeClient([], discovery({ title_en: '', steps_en: [] })))

    await openWizard()
    expect(screen.getByText('网易邮箱：如何开启 IMAP 并获取授权码')).toBeTruthy()
    expect(screen.getByText('生成授权码并填入此处')).toBeTruthy()
  })

  it('en-US 下第三步与连接测试结果取英文词', async () => {
    setLocalePreference('en-US')
    const client = fakeClient()
    client.testConnection.mockResolvedValue({
      ok: true, imap_ok: true, smtp_ok: null, send_imap_id: true,
      diagnosis: { code: 'OK', message_zh: '一切正常', message_en: 'All good' },
    })
    renderPage(client)

    await openWizard()
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect(screen.getByLabelText('App password / authorization code')).toBeTruthy()
    expect(screen.getByPlaceholderText('Not your mailbox login password')).toBeTruthy()

    fireEvent.change(screen.getByLabelText('App password / authorization code'), {
      target: { value: 'app-password' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Test connection' }))

    expect(await screen.findByText('Connection succeeded — you can save now.')).toBeTruthy()
    expect(client.testConnection).toHaveBeenCalledTimes(1)
    expect(screen.getByText('Incoming OK · Outgoing not tested · IMAP ID sent')).toBeTruthy()
    expect(screen.getByText('All good')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Save encrypted' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Back' })).toBeTruthy()
  })

  it('en-US 下空状态与删除确认取英文词', async () => {
    setLocalePreference('en-US')
    const client = fakeClient([account('acc-1', 'someone@163.com')])
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    renderPage(client)

    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }))
    expect(confirm).toHaveBeenCalledWith('Delete someone@163.com? Cached messages will be removed as well.')
    confirm.mockRestore()

    cleanup()
    renderPage(fakeClient([]))
    expect(await screen.findByText('No mailbox linked yet')).toBeTruthy()
    expect(screen.getByText(/Choose “Add mailbox”/)).toBeTruthy()
  })
})
