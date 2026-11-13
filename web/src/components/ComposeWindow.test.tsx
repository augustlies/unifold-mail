// @vitest-environment jsdom
import type { Account, MessageDetail } from '@unifold/shared'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setLocalePreference } from '../appI18n'
import { buildComposeInitialState } from '../lib/composeInit'
import { ComposeWindow, canSendCompose } from './ComposeWindow'
import { DESKTOP_MEDIA_QUERY } from './MobileMailNav'

function makeAccount(overrides: Partial<Account> = {}): Account {
  return {
    id: 'acc-1', user_id: 'u-1', email_address: 'me@example.com', display_name: 'Work', color: '#2563eb',
    provider_code: 'gmail', auth_type: 'password', imap_host: 'imap.example.com', imap_port: 993,
    imap_security: 'tls', imap_username: 'me@example.com', send_imap_id: false, receive_only: false,
    smtp_host: 'smtp.example.com', smtp_port: 465, smtp_security: 'tls', smtp_username: 'me@example.com',
    key_version: 1, sync_days: 30, sync_enabled: true, status: 'active', last_error: '', last_synced_at: 0,
    created_at: 0, updated_at: 0, ...overrides,
  }
}

function makeDetail(accountId: string, toAddress: string): MessageDetail {
  return {
    message: {
      id: 'msg-1', user_id: 'u-1', account_id: accountId, folder_id: 'fld-1', remote_uid: 10, modseq: 0,
      message_id: '<m1@example.org>', x_gm_msgid: '', x_gm_thrid: '', thread_id: 'thr-1', in_reply_to: '',
      references_header: '', is_draft: false, attachment_names: '', subject: '周报', from_name: 'Alice',
      from_address: 'alice@example.org', to_json: JSON.stringify([{ name: '', address: toAddress }]),
      cc_json: '[]', bcc_json: '[]', reply_to_json: '[]', snippet: '', body_fetched: true, sent_at: 1700000000,
      received_at: 1700000001, is_read: true, is_starred: false, is_answered: false, has_attachments: false,
      size_bytes: 512, created_at: 0, updated_at: 0,
    },
    body_plain: '你好',
    body_html: '',
    attachments: [],
  } as MessageDetail
}

const work = makeAccount()
const school = makeAccount({ id: 'acc-2', email_address: 'me@example.edu', display_name: 'School' })
const readOnly = makeAccount({ id: 'acc-3', email_address: 'notify@example.net', display_name: 'Notify', receive_only: true })
const accounts = [work, school, readOnly]

function mockViewport(isDesktop: boolean) {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: vi.fn((query: string) => ({
      matches: query === DESKTOP_MEDIA_QUERY ? isDesktop : false,
      media: query, onchange: null,
      addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {},
      dispatchEvent: () => false,
    })),
  })
}

function fromSelect(): HTMLSelectElement {
  return screen.getByLabelText('发件人') as HTMLSelectElement
}

beforeEach(() => {
  setLocalePreference('zh-CN')
  mockViewport(true)
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('ComposeWindow 发件邮箱（M3-T08c 第 6 条）', () => {
  it('回复时默认选中收到原邮件的那个邮箱', () => {
    const initial = buildComposeInitialState('reply', makeDetail('acc-2', 'me@example.edu'), accounts)
    render(<ComposeWindow initial={initial} accounts={accounts} onClose={() => {}} />)
    expect(fromSelect().value).toBe('acc-2')
    expect(screen.getByRole('dialog', { name: '回复' })).toBeTruthy()
    expect(screen.queryByText(/已自动切换/)).toBeNull()
  })

  it('仅收信邮箱不出现在发件下拉里', () => {
    render(<ComposeWindow initial={buildComposeInitialState('new', null, accounts)} accounts={accounts} onClose={() => {}} />)
    const values = within(fromSelect()).getAllByRole('option').map((option) => (option as HTMLOptionElement).value)
    expect(values).toEqual(['acc-1', 'acc-2'])
    expect(screen.queryByText(/notify@example\.net/)).toBeNull()
  })

  it('回复仅收信邮箱的来信时回退到首个可发信邮箱并显示提示条', () => {
    const initial = buildComposeInitialState('reply', makeDetail('acc-3', 'notify@example.net'), accounts)
    render(<ComposeWindow initial={initial} accounts={accounts} onClose={() => {}} />)
    expect(fromSelect().value).toBe('acc-1')
    expect(screen.getByText('原收信邮箱不能用于发信，已自动切换到可用的发信邮箱。')).toBeTruthy()
  })

  it('没有可发信邮箱时下拉禁用并说明原因，发送按钮禁用', () => {
    const initial = buildComposeInitialState('new', null, [readOnly])
    render(<ComposeWindow initial={{ ...initial, to: ['a@example.org'] }} accounts={[readOnly]} onClose={() => {}} />)
    expect(fromSelect().disabled).toBe(true)
    expect(screen.getByText(/没有可用于发信的邮箱/)).toBeTruthy()
    expect((screen.getByRole('button', { name: '发送' }) as HTMLButtonElement).disabled).toBe(true)
  })
})

describe('ComposeWindow 表单', () => {
  it('抄送/密送默认收起，点开后出现两个字段', () => {
    render(<ComposeWindow initial={buildComposeInitialState('new', null, accounts)} accounts={accounts} onClose={() => {}} />)
    expect(screen.queryByText('抄送', { selector: 'label' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '抄送/密送' }))
    expect(screen.getByText('抄送', { selector: 'label' })).toBeTruthy()
    expect(screen.getByText('密送', { selector: 'label' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: '抄送/密送' })).toBeNull()
  })

  it('全部回复带抄送时直接展开抄送/密送', () => {
    const initial = { ...buildComposeInitialState('new', null, accounts), cc: ['c@example.org'] }
    render(<ComposeWindow initial={initial} accounts={accounts} onClose={() => {}} />)
    expect(screen.getByText('c@example.org')).toBeTruthy()
  })

  it('没有收件人时发送禁用，加上收件人后可点并回调当前内容', () => {
    const onSend = vi.fn()
    render(<ComposeWindow initial={buildComposeInitialState('new', null, accounts)} accounts={accounts} onClose={() => {}} onSend={onSend} />)
    const send = screen.getByRole('button', { name: '发送' }) as HTMLButtonElement
    expect(send.disabled).toBe(true)
    const to = screen.getByLabelText('收件人')
    fireEvent.change(to, { target: { value: 'bob@example.org' } })
    fireEvent.keyDown(to, { key: 'Enter' })
    fireEvent.change(screen.getByLabelText('主题'), { target: { value: '你好' } })
    expect(send.disabled).toBe(false)
    fireEvent.click(send)
    expect(onSend).toHaveBeenCalledWith(expect.objectContaining({ fromAccountId: 'acc-1', to: ['bob@example.org'], subject: '你好' }))
  })

  it('canSendCompose 拒绝非法地址与仅收信发件邮箱', () => {
    const base = { ...buildComposeInitialState('new', null, accounts), to: ['bob@example.org'] }
    expect(canSendCompose(base, accounts)).toBe(true)
    expect(canSendCompose({ ...base, cc: ['bad@'] }, accounts)).toBe(false)
    expect(canSendCompose({ ...base, fromAccountId: 'acc-3' }, accounts)).toBe(false)
    expect(canSendCompose({ ...base, fromAccountId: '' }, accounts)).toBe(false)
  })

  it('宽屏可最小化成标题条、展开成整栏，关闭回调 onClose', () => {
    const onClose = vi.fn()
    render(<ComposeWindow initial={buildComposeInitialState('new', null, accounts)} accounts={accounts} onClose={onClose} />)
    const win = screen.getByTestId('compose-window')
    fireEvent.click(screen.getByRole('button', { name: '最小化' }))
    expect(win.getAttribute('data-mode')).toBe('minimized')
    expect(screen.queryByRole('textbox', { name: '正文' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '写邮件' }))
    expect(win.getAttribute('data-mode')).toBe('normal')
    fireEvent.click(screen.getByRole('button', { name: '展开' }))
    expect(win.getAttribute('data-mode')).toBe('expanded')
    fireEvent.click(screen.getByRole('button', { name: '关闭' }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('手机宽度用从下方全屏的 sheet', () => {
    mockViewport(false)
    render(<ComposeWindow initial={buildComposeInitialState('new', null, accounts)} accounts={accounts} onClose={() => {}} />)
    expect(screen.queryByTestId('compose-window')).toBeNull()
    const sheet = screen.getByTestId('compose-sheet')
    expect(sheet.getAttribute('role')).toBe('dialog')
    expect(within(sheet).getByText('写邮件')).toBeTruthy()
    expect(within(sheet).getByLabelText('发件人')).toBeTruthy()
  })
})
