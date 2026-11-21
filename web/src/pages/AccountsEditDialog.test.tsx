// @vitest-environment jsdom
import "../testing/resizeObserverStub"
import type { Account, PatchAccountRequest, UnifoldClient } from '@unifold/shared'
import { UnifoldApiError } from '@unifold/shared'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setLocalePreference } from '../appI18n'
import { AccountsPage } from './AccountsPage'

const account: Account = {
  id: 'failed-account', user_id: 'owner', email_address: 'expired@example.test',
  display_name: 'Expired mailbox', color: '#3B82F6', provider_code: 'custom', auth_type: 'password',
  imap_host: 'imap.example.test', imap_port: 993, imap_security: 'tls', imap_username: 'expired',
  smtp_host: 'smtp.example.test', smtp_port: 465, smtp_security: 'tls', smtp_username: 'expired',
  receive_only: false, send_imap_id: false, sync_enabled: true, sync_days: 30,
  status: 'auth_error', last_error: 'Authorization failed', key_version: 1,
  last_synced_at: 0, created_at: 0, updated_at: 0,
}

function setup(overrides: Partial<Account> = {}, otherAccounts: Account[] = []) {
  const client = {
    listAccounts: vi.fn().mockResolvedValue({ accounts: [{ ...account, ...overrides }, ...otherAccounts], total: 1 + otherAccounts.length }),
    updateAccount: vi.fn<(id: string, patch: PatchAccountRequest) => Promise<Account>>().mockResolvedValue(account),
    testConnection: vi.fn(), startOAuth2Authorize: vi.fn(),
  }
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  render(<QueryClientProvider client={queries}>
    <AccountsPage client={client as unknown as UnifoldClient} username="admin" onSignOut={vi.fn()} />
  </QueryClientProvider>)
  return client
}

async function open(label = '更新授权码') {
  const trigger = await screen.findByRole('button', { name: label })
  trigger.focus()
  fireEvent.click(trigger)
  return screen.findByRole('dialog', { name: label })
}

beforeEach(() => setLocalePreference('zh-CN'))
afterEach(cleanup)

describe('account edit dialog', () => {
  it.each(['active', 'auth_error', 'network_error', 'syncing'] as const)('opens for %s and restores focus on Escape', async (status) => {
    const client = setup({ status })
    const label = status === 'auth_error' ? '更新授权码' : status === 'network_error' ? '修复连接' : '编辑'
    const dialog = await open(label)
    expect(dialog.closest('li')).toBeNull()
    await waitFor(() => expect(document.activeElement).toBe(status === 'network_error' ? screen.getByText('IMAP / SMTP 设置')
      : screen.getByLabelText(status === 'auth_error' ? '新授权码 / 应用专用密码' : '显示名称')))
    fireEvent.keyDown(document.activeElement!, { key: 'Escape', code: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(document.activeElement).toBe(screen.getByRole('button', { name: label }))
    expect(client.updateAccount).not.toHaveBeenCalled()
    expect(client.startOAuth2Authorize).not.toHaveBeenCalled()
    expect(client.testConnection).not.toHaveBeenCalled()
  })

  it('updates the failed account by ID with connection settings and a new credential', async () => {
    const client = setup()
    const dialog = await open()
    expect(within(dialog).getByLabelText('新授权码 / 应用专用密码').getAttribute('type')).toBe('password')
    fireEvent.click(screen.getByText('高级设置'))
    expect((screen.getByLabelText('IMAP 主机') as HTMLInputElement).value).toBe(account.imap_host)
    fireEvent.change(screen.getByLabelText('IMAP 主机'), { target: { value: 'new.example.test' } })
    fireEvent.change(screen.getByLabelText('新授权码 / 应用专用密码'), { target: { value: 'replacement-test-secret' } })
    fireEvent.click(screen.getByRole('button', { name: '保存修改' }))
    await waitFor(() => expect(client.updateAccount).toHaveBeenCalledWith(account.id, expect.objectContaining({
      imap: { host: 'new.example.test', port: 993, security: 'tls', username: 'expired' },
      credential: 'replacement-test-secret',
    })))
    expect(client.updateAccount.mock.calls[0]![1]).not.toHaveProperty('status')
    expect(client.updateAccount.mock.calls[0]![1]).not.toHaveProperty('user_id')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.getByText('授权失效')).toBeTruthy()
    expect(client.testConnection).not.toHaveBeenCalled()
  })

  it('updates an expired mailbox password without testing the old authorization', async () => {
    const client = setup({ display_name: 'sueedorothy', status: 'auth_error' })
    await open()
    expect(screen.getByRole('dialog').getAttribute('aria-describedby')).toBeTruthy()
    const hint = screen.getByText('输入新的应用专用密码会替换已保存的授权码。留空则保留原授权码。')
    expect(screen.getByLabelText('新授权码 / 应用专用密码').getAttribute('aria-describedby')).toBe(hint.id)
    expect(screen.getByText('高级设置').closest('details')?.open).toBe(false)
    fireEvent.change(screen.getByLabelText('新授权码 / 应用专用密码'), { target: { value: 'replacement-test-secret' } })
    fireEvent.click(screen.getByRole('button', { name: '保存修改' }))
    await waitFor(() => expect(client.updateAccount).toHaveBeenCalledWith(account.id, {
      display_name: 'sueedorothy', color: account.color, receive_only: false, sync_enabled: true,
      credential: 'replacement-test-secret',
    }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(client.listAccounts).toHaveBeenCalledTimes(2)
    expect(client.testConnection).not.toHaveBeenCalled()
    expect(client.startOAuth2Authorize).not.toHaveBeenCalled()
  })

  it('updates failed connection settings while preserving a blank credential', async () => {
    const client = setup({ status: 'network_error', last_error: 'Connection timed out' })
    const dialog = await open('修复连接')
    expect(within(dialog).getByText('Connection timed out')).toBeTruthy()
    expect(within(dialog).getByText(/核对邮箱服务商/)).toBeTruthy()
    expect(within(dialog).getByText('IMAP / SMTP 设置').closest('details')?.open).toBe(true)
    fireEvent.change(screen.getByLabelText('IMAP 端口'), { target: { value: '143' } })
    fireEvent.change(screen.getByLabelText('IMAP 加密方式'), { target: { value: 'starttls' } })
    fireEvent.change(screen.getByLabelText('SMTP 用户名'), { target: { value: 'corrected-user' } })
    fireEvent.click(screen.getByRole('button', { name: '保存并重试连接' }))
    await waitFor(() => expect(client.updateAccount).toHaveBeenCalledWith(account.id, {
      display_name: account.display_name, color: account.color, receive_only: false, sync_enabled: true,
      imap: { host: account.imap_host, port: 143, security: 'starttls', username: 'expired' },
      smtp: { host: account.smtp_host, port: 465, security: 'tls', username: 'corrected-user' },
    }))
  })

  it.each([
    ['mailbox@gmail.com', 'custom', 'google'],
    ['mailbox@example.test', 'outlook', 'microsoft'],
  ] as const)('starts OAuth reauthorization for %s only on explicit click', async (email, providerCode, provider) => {
    const client = setup({ auth_type: 'oauth2', email_address: email, provider_code: providerCode })
    client.startOAuth2Authorize.mockImplementation(() => new Promise(() => {}))
    const reauthorize = await screen.findByRole('button', { name: '重新授权' })
    expect(client.startOAuth2Authorize).not.toHaveBeenCalled()
    await open('编辑')
    expect(client.startOAuth2Authorize).not.toHaveBeenCalled()
    expect(screen.queryByLabelText(/应用专用密码/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    fireEvent.click(reauthorize)
    expect(client.startOAuth2Authorize.mock.calls).toEqual([[{ provider, email_address: email }]])
    expect((await screen.findByRole<HTMLButtonElement>('button', { name: '正在打开授权页…' })).disabled).toBe(true)
    expect(client.updateAccount).not.toHaveBeenCalled()
  })

  it.each([
    [new UnifoldApiError('ERR_OAUTH2_PROVIDER_DISABLED', 'disabled', 400), '此邮箱服务商的 OAuth 授权未启用，请联系管理员。'],
    [new Error('offline'), '无法打开授权页，请重试。'],
  ])('explains OAuth start failures and allows a retry', async (error, message) => {
    const client = setup({ auth_type: 'oauth2', provider_code: 'gmail' })
    client.startOAuth2Authorize.mockRejectedValue(error)
    fireEvent.click(await screen.findByRole('button', { name: '重新授权' }))
    expect((await screen.findByRole('alert')).textContent).toBe(message)
    expect(screen.getByRole<HTMLButtonElement>('button', { name: '重新授权' }).disabled).toBe(false)
  })

  it('closes with the close button without saving', async () => {
    const client = setup()
    await open()
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(client.updateAccount).not.toHaveBeenCalled()
  })

  it('shows saving progress and prevents duplicate submissions', async () => {
    const client = setup()
    let finish!: (value: Account) => void
    client.updateAccount.mockImplementation(() => new Promise((resolve) => { finish = resolve }))
    await open()
    fireEvent.click(screen.getByRole('button', { name: '保存修改' }))
    const saving = await screen.findByRole('button', { name: '正在保存…' })
    expect((saving as HTMLButtonElement).disabled).toBe(true)
    fireEvent.submit(saving.closest('form')!)
    expect(client.updateAccount).toHaveBeenCalledTimes(1)
    finish(account)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('saves only the selected mailbox when several accounts are listed', async () => {
    const second = { ...account, id: 'second-account', display_name: 'Second mailbox', email_address: 'second@example.test' }
    const client = setup({}, [second])
    const card = (await screen.findByText('Second mailbox')).closest('li')!
    fireEvent.click(within(card).getByRole('button', { name: '更新授权码' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(second.email_address)).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: '保存修改' }))
    await waitFor(() => expect(client.updateAccount).toHaveBeenCalledWith(second.id, {
      display_name: second.display_name, color: second.color, receive_only: false, sync_enabled: true,
    }))
    expect(client.updateAccount).toHaveBeenCalledTimes(1)
  })

  it('cancel discards edits; blank credential and unchanged servers are omitted', async () => {
    const client = setup()
    await open()
    fireEvent.change(screen.getByLabelText('显示名称'), { target: { value: 'discard me' } })
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(client.updateAccount).not.toHaveBeenCalled()
    await open()
    expect((screen.getByLabelText('显示名称') as HTMLInputElement).value).toBe(account.display_name)
    fireEvent.click(screen.getByRole('button', { name: '保存修改' }))
    await waitFor(() => expect(client.updateAccount).toHaveBeenCalledTimes(1))
    expect(client.updateAccount.mock.calls[0]![1]).toEqual({ display_name: account.display_name,
      color: account.color, receive_only: false, sync_enabled: true })
  })

  it('validates ports and host changes before saving', async () => {
    const client = setup()
    await open()
    fireEvent.click(screen.getByText('高级设置'))
    fireEvent.change(screen.getByLabelText('IMAP 端口'), { target: { value: '65536' } })
    fireEvent.click(screen.getByRole('button', { name: '保存修改' }))
    expect(await screen.findByRole('alert')).toBeTruthy()
    expect(client.updateAccount).not.toHaveBeenCalled()
    fireEvent.change(screen.getByLabelText('IMAP 端口'), { target: { value: '993' } })
    fireEvent.change(screen.getByLabelText('IMAP 主机'), { target: { value: 'new.example.test' } })
    fireEvent.click(screen.getByRole('button', { name: '保存修改' }))
    expect(screen.getByRole('alert').textContent).toContain('新的授权码')
    expect(client.updateAccount).not.toHaveBeenCalled()
  })

  it('keeps receive-only SMTP disabled and omits it from the patch', async () => {
    const client = setup({ receive_only: true, smtp_host: '' })
    await open()
    fireEvent.click(screen.getByText('高级设置'))
    expect((screen.getByLabelText('SMTP 主机') as HTMLInputElement).disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: '保存修改' }))
    await waitFor(() => expect(client.updateAccount).toHaveBeenCalledTimes(1))
    expect(client.updateAccount.mock.calls[0]![1]).not.toHaveProperty('smtp')
  })

  it('keeps entered values and the dialog open when save fails', async () => {
    const client = setup()
    client.updateAccount.mockRejectedValue(new UnifoldApiError('NOT_FOUND', 'Mailbox not found', 404))
    await open()
    fireEvent.change(screen.getByLabelText('显示名称'), { target: { value: 'keep me' } })
    fireEvent.click(screen.getByRole('button', { name: '保存修改' }))
    expect((await screen.findByRole('alert')).textContent).toBe('Mailbox not found')
    expect(screen.getByRole('dialog')).toBeTruthy()
    expect((screen.getByLabelText('显示名称') as HTMLInputElement).value).toBe('keep me')
  })
})
