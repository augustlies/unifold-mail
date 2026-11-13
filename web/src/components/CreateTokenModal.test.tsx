// @vitest-environment jsdom
import '../testing/resizeObserverStub'
import type { Account, CreateAgentTokenInput } from '@unifold/shared'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CreateTokenModal } from './CreateTokenModal'

const DAY_MS = 24 * 60 * 60 * 1000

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

const ACCOUNTS = [makeAccount('acc-1', 'me@163.com'), makeAccount('acc-2', 'work@qq.com')]

function renderModal(overrides: { accounts?: Account[] } = {}) {
  const onSubmit = vi.fn<(values: CreateAgentTokenInput) => void>()
  const onClose = vi.fn()
  render(
    <CreateTokenModal
      open
      accounts={overrides.accounts ?? ACCOUNTS}
      onClose={onClose}
      onSubmit={onSubmit}
    />,
  )
  return { onSubmit, onClose }
}

function submit() {
  fireEvent.click(screen.getByRole('button', { name: '创建 AI 令牌' }))
}

function fillName(value = '收件箱助手') {
  fireEvent.change(screen.getByLabelText('令牌名称'), { target: { value } })
}

function choosePermission(title: string) {
  fireEvent.click(screen.getByRole('radio', { name: new RegExp(title) }))
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('CreateTokenModal 表单结构', () => {
  it('渲染三档权限单选与每档说明文案，且不露出内部字段名', () => {
    renderModal()
    expect(screen.getByRole('heading', { name: '创建 AI 令牌' })).toBeTruthy()
    expect(screen.getByText('包括以后新添加的邮箱。')).toBeTruthy()
    expect(document.body.textContent).not.toContain('allowed_account_ids')
    expect(screen.getByRole('radio', { name: /只读/ })).toBeTruthy()
    expect(screen.getByRole('radio', { name: /允许整理/ })).toBeTruthy()
    expect(screen.getByRole('radio', { name: /允许发信/ })).toBeTruthy()
    expect(screen.getByText('只能读取邮件与搜索，不能改动任何邮件。')).toBeTruthy()
    expect(screen.getByText('可读取，并可归档、移动、标记已读，不能发信。')).toBeTruthy()
    expect(screen.getByText('可读取、整理，并可代你发信（发信确认策略见下方）。')).toBeTruthy()
  })

  it('默认「全部邮箱」，切到指定邮箱后展示邮箱多选', () => {
    renderModal()
    const all = screen.getByRole('radio', { name: /全部邮箱/ }) as HTMLInputElement
    expect(all.checked).toBe(true)
    expect(screen.queryByRole('checkbox', { name: /me@163.com/ })).toBeNull()

    fireEvent.click(screen.getByRole('radio', { name: /指定邮箱/ }))
    // 发信确认区块的复选框不算邮箱多选。
    const boxes = screen
      .getAllByRole('checkbox')
      .filter((box) => !(box as HTMLInputElement).closest('fieldset')?.textContent?.includes('AI 发信确认')) as HTMLInputElement[]
    expect(boxes).toHaveLength(2)
    expect(screen.getByText('me@163.com')).toBeTruthy()
    expect(screen.getByText('work@qq.com')).toBeTruthy()
    expect(boxes.every((box) => !box.checked)).toBe(true)
  })

  it('过期时间提供 7/30/90 天与永不过期预设', () => {
    renderModal()
    const select = screen.getByLabelText('过期时间') as HTMLSelectElement
    const options = within(select)
      .getAllByRole('option')
      .map((option) => option.textContent)
    expect(options).toEqual(['7 天后过期', '30 天后过期', '90 天后过期', '永不过期'])
    expect(select.value).toBe('30')
  })

  it('open 为 false 时不渲染弹窗', () => {
    render(
      <CreateTokenModal open={false} accounts={ACCOUNTS} onClose={vi.fn()} onSubmit={vi.fn()} />,
    )
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})

describe('CreateTokenModal 校验', () => {
  it('名称、档位、邮箱范围都为空时就地提示且不回调', () => {
    const { onSubmit } = renderModal()
    fireEvent.click(screen.getByRole('radio', { name: /指定邮箱/ }))
    submit()

    const alerts = screen.getAllByRole('alert').map((node) => node.textContent)
    expect(alerts).toContain('请填写令牌名称，便于日后辨认。')
    expect(alerts).toContain('请选择一档权限。')
    expect(alerts).toContain('请至少勾选一个邮箱，或改为「全部邮箱」。')
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('名称只有空白视为未填', () => {
    const { onSubmit } = renderModal()
    fillName('   ')
    choosePermission('只读')
    submit()

    expect(screen.getByText('请填写令牌名称，便于日后辨认。')).toBeTruthy()
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('过期时间不在预设内（如已过期）时提示且不回调', () => {
    const { onSubmit } = renderModal()
    fillName()
    choosePermission('只读')
    // 预设只有 7/30/90 天与永不过期，任何过去时间都不在可选范围内。
    fireEvent.change(screen.getByLabelText('过期时间'), { target: { value: '-1' } })
    submit()

    expect(screen.getByText('请选择有效的过期时间。')).toBeTruthy()
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('勾选邮箱后错误提示消失', () => {
    const { onSubmit } = renderModal()
    fillName()
    choosePermission('允许整理')
    fireEvent.click(screen.getByRole('radio', { name: /指定邮箱/ }))
    submit()
    expect(screen.getByText('请至少勾选一个邮箱，或改为「全部邮箱」。')).toBeTruthy()

    fireEvent.click(screen.getByRole('checkbox', { name: 'me@163.com' }))
    submit()
    expect(screen.queryByText('请至少勾选一个邮箱，或改为「全部邮箱」。')).toBeNull()
    expect(onSubmit).toHaveBeenCalledTimes(1)
  })
})

describe('CreateTokenModal 提交回调', () => {
  it('全部邮箱 + 永不过期时回调 ["*"] 与 expires_at 0', () => {
    const { onSubmit } = renderModal()
    fillName('  收件箱助手  ')
    choosePermission('只读')
    fireEvent.change(screen.getByLabelText('过期时间'), { target: { value: '0' } })
    submit()

    expect(onSubmit).toHaveBeenCalledTimes(1)
    expect(onSubmit.mock.calls[0]?.[0]).toEqual({
      name: '收件箱助手',
      permission_level: 'read',
      allowed_account_ids: ['*'],
      require_send_approval: true,
      daily_send_limit: undefined,
      expires_at: 0,
    })
  })

  it('指定邮箱时回调勾选的 ID 数组，过期时间按天数换算', () => {
    const now = Date.UTC(2026, 0, 1, 0, 0, 0)
    vi.spyOn(Date, 'now').mockReturnValue(now)
    const { onSubmit } = renderModal()
    fillName('发信助手')
    choosePermission('允许发信')
    fireEvent.click(screen.getByRole('radio', { name: /指定邮箱/ }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'work@qq.com' }))
    fireEvent.change(screen.getByLabelText('过期时间'), { target: { value: '7' } })
    submit()

    expect(onSubmit.mock.calls[0]?.[0]).toEqual({
      name: '发信助手',
      permission_level: 'send',
      allowed_account_ids: ['acc-2'],
      require_send_approval: true,
      daily_send_limit: undefined,
      expires_at: now + 7 * DAY_MS,
    })
  })

  it('没有邮箱账号时只能选全部邮箱', () => {
    const { onSubmit } = renderModal({ accounts: [] })
    fireEvent.click(screen.getByRole('radio', { name: /指定邮箱/ }))
    expect(screen.getByText('还没有邮箱账号，只能先选「全部邮箱」。')).toBeTruthy()

    fireEvent.click(screen.getByRole('radio', { name: /全部邮箱/ }))
    fillName()
    choosePermission('允许整理')
    submit()
    expect(onSubmit.mock.calls[0]?.[0].allowed_account_ids).toEqual(['*'])
  })

  it('取消按钮调用 onClose 且不回调', () => {
    const { onSubmit, onClose } = renderModal()
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(onSubmit).not.toHaveBeenCalled()
  })
})
