// @vitest-environment jsdom
import { UnifoldApiError, type DiscoveryConfig, type UnifoldClient } from '@unifold/shared'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AccountsPage } from './AccountsPage'

const discovery: DiscoveryConfig = {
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
  },
}

function fakeClient() {
  return {
    listAccounts: vi.fn().mockResolvedValue({ accounts: [], total: 0 }),
    autodiscover: vi.fn().mockResolvedValue(discovery),
    testConnection: vi.fn(),
    createAccount: vi.fn(),
    updateAccount: vi.fn(),
    deleteAccount: vi.fn(),
  }
}

function renderPage(client: ReturnType<typeof fakeClient>) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  render(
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
async function openWizard(): Promise<HTMLInputElement> {
  fireEvent.click(screen.getByRole('button', { name: '添加邮箱' }))
  fireEvent.change(screen.getByLabelText('邮箱地址'), { target: { value: 'someone@163.com' } })
  fireEvent.click(screen.getByRole('button', { name: '下一步' }))
  return (await screen.findByDisplayValue('imap.163.com')) as HTMLInputElement
}

afterEach(cleanup)

describe('AccountsPage 添加邮箱向导', () => {
  it('输入邮箱地址后自动填充收发信服务器并展示授权码获取步骤', async () => {
    const client = fakeClient()
    renderPage(client)

    const imapHost = await openWizard()

    expect(client.autodiscover).toHaveBeenCalledWith('someone@163.com')
    expect(imapHost.value).toBe('imap.163.com')
    expect((screen.getByLabelText('IMAP 端口') as HTMLInputElement).value).toBe('993')
    expect((screen.getByLabelText('SMTP 主机') as HTMLInputElement).value).toBe('smtp.163.com')
    expect((screen.getByLabelText('SMTP 端口') as HTMLInputElement).value).toBe('465')
    expect(screen.getByText('网易邮箱：如何开启 IMAP 并获取授权码')).toBeTruthy()
    expect(screen.getByText('生成授权码并填入此处')).toBeTruthy()
    expect(screen.getByText('识别方式：内置服务商库 · 登录时自动发送 IMAP ID（网易邮箱必需）')).toBeTruthy()
  })

  it('勾选「只收不发」后禁用发信服务器字段', async () => {
    renderPage(fakeClient())
    await openWizard()

    expect((screen.getByLabelText('SMTP 主机') as HTMLInputElement).disabled).toBe(false)
    fireEvent.click(screen.getByLabelText(/只收不发/))

    expect((screen.getByLabelText('SMTP 主机') as HTMLInputElement).disabled).toBe(true)
    expect((screen.getByLabelText('SMTP 端口') as HTMLInputElement).disabled).toBe(true)
    expect((screen.getByLabelText('SMTP 加密方式') as HTMLSelectElement).disabled).toBe(true)
    expect(screen.getByText('未启用（只收不发）')).toBeTruthy()
  })

  it('测试连接成功后「保存并加密」带上授权码与颜色标签', async () => {
    const client = fakeClient()
    client.testConnection.mockResolvedValue({
      ok: true, imap_ok: true, smtp_ok: true, send_imap_id: true,
    })
    client.createAccount.mockResolvedValue({
      id: 'acc-1', email_address: 'someone@163.com', display_name: 'someone@163.com',
    })
    renderPage(client)
    await openWizard()

    fireEvent.click(screen.getByRole('button', { name: '下一步' }))
    fireEvent.change(screen.getByLabelText('授权码 / 应用专用密码'), {
      target: { value: 'app-password' },
    })
    fireEvent.click(screen.getByRole('button', { name: '测试连接' }))
    expect(await screen.findByText('连接成功，可以保存了。')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: '保存并加密' }))
    await waitFor(() => expect(client.createAccount).toHaveBeenCalledTimes(1))

    const payload = (client.createAccount.mock.calls[0] as unknown[])[0] as Record<string, unknown>
    expect(payload.email_address).toBe('someone@163.com')
    expect(payload.credential).toBe('app-password')
    expect(payload.color).toBe('#3B82F6')
    expect(payload.receive_only).toBe(false)
    expect((payload.imap as Record<string, unknown>).host).toBe('imap.163.com')
  })

  it('只收不发时保存请求不携带 SMTP 服务器配置', async () => {
    const client = fakeClient()
    client.testConnection.mockResolvedValue({
      ok: true, imap_ok: true, smtp_ok: null, send_imap_id: true,
    })
    client.createAccount.mockResolvedValue({ id: 'acc-2', email_address: 'someone@163.com' })
    renderPage(client)
    await openWizard()

    fireEvent.click(screen.getByLabelText(/只收不发/))
    fireEvent.click(screen.getByRole('button', { name: '下一步' }))
    fireEvent.change(screen.getByLabelText('授权码 / 应用专用密码'), {
      target: { value: 'app-password' },
    })
    fireEvent.click(screen.getByRole('button', { name: '测试连接' }))
    expect(await screen.findByText('连接成功，可以保存了。')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: '保存并加密' }))
    await waitFor(() => expect(client.createAccount).toHaveBeenCalledTimes(1))

    const payload = (client.createAccount.mock.calls[0] as unknown[])[0] as Record<string, unknown>
    expect(payload.receive_only).toBe(true)
    expect(payload.smtp).toBeUndefined()
  })

  it('自动发现失败时停留在第一步并给出中文提示', async () => {
    const client = fakeClient()
    client.autodiscover.mockRejectedValue(
      new UnifoldApiError('DISCOVERY_FAILED', 'mailbox discovery failed', 502),
    )
    renderPage(client)

    fireEvent.click(screen.getByRole('button', { name: '添加邮箱' }))
    fireEvent.change(screen.getByLabelText('邮箱地址'), { target: { value: 'someone@unknown.test' } })
    fireEvent.click(screen.getByRole('button', { name: '下一步' }))

    expect((await screen.findByRole('alert')).textContent).toBe(
      '自动发现失败，请展开「高级设置」手动填写收发信服务器。',
    )
    expect(screen.getByLabelText('邮箱地址')).toBeTruthy()
  })

  it('测试成功后再改授权码，旧测试结果清掉，有授权码仍可保存', async () => {
    const client = fakeClient()
    client.testConnection.mockResolvedValue({
      ok: true, imap_ok: true, smtp_ok: true, send_imap_id: true,
    })
    renderPage(client)
    await openWizard()

    fireEvent.click(screen.getByRole('button', { name: '下一步' }))
    const credential = screen.getByLabelText('授权码 / 应用专用密码')
    fireEvent.change(credential, { target: { value: 'first-password' } })
    fireEvent.click(screen.getByRole('button', { name: '测试连接' }))
    expect(await screen.findByText('连接成功，可以保存了。')).toBeTruthy()
    expect((screen.getByRole('button', { name: '保存并加密' }) as HTMLButtonElement).disabled).toBe(false)

    fireEvent.change(credential, { target: { value: 'second-password' } })

    expect(screen.queryByText('连接成功，可以保存了。')).toBeNull()
    expect((screen.getByRole('button', { name: '保存并加密' }) as HTMLButtonElement).disabled).toBe(false)

    fireEvent.change(credential, { target: { value: '' } })
    expect((screen.getByRole('button', { name: '保存并加密' }) as HTMLButtonElement).disabled).toBe(true)
  })
})
