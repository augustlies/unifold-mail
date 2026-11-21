// @vitest-environment jsdom
// 白瓷改版 M8-P12 外观守卫：邮箱账户页、OAuth2 回跳提示条、三步添加邮箱向导与 OAuth 按钮。
// 只断言外观类名与结构，功能行为仍由各组件自己的测试覆盖。
import '../testing/resizeObserverStub'
import type { Account, DiscoveryConfig, UnifoldClient } from '@unifold/shared'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setLocalePreference } from '../appI18n'
import { AddAccountModal } from '../components/AddAccountModal'
import { AddAccountOAuthButtons } from '../components/AddAccountOAuthButtons'
import { selectField } from '../components/AddAccountModalServerFields'
import { OAuth2ReturnNotice } from '../components/OAuth2ReturnNotice'
import { AccountsPage } from './AccountsPage'

const NOW = 1_760_000_000

// 旧版前缀拆开书写：全仓检索该前缀必须零命中（M8-P18 已物理删除 desktop-v7.css）。
const LEGACY_V7 = 'v' + '7-'

function makeAccount(overrides: Partial<Account> = {}): Account {
  return {
    id: 'acc-1', user_id: 'u1', email_address: 'someone@163.com', display_name: '工作邮箱',
    color: '#3B82F6', provider_code: 'netease', auth_type: 'password',
    imap_host: 'imap.163.com', imap_port: 993, imap_security: 'tls', imap_username: 'someone@163.com',
    send_imap_id: true, receive_only: false, smtp_host: 'smtp.163.com', smtp_port: 465,
    smtp_security: 'tls', smtp_username: 'someone@163.com', key_version: 1, sync_days: 30,
    sync_enabled: true, status: 'active', last_error: '', last_synced_at: NOW,
    created_at: NOW, updated_at: NOW, ...overrides,
  }
}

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

function fakeClient(accounts: Account[] = [makeAccount()]) {
  return {
    listAccounts: vi.fn().mockResolvedValue({ accounts, total: accounts.length }),
    autodiscover: vi.fn().mockResolvedValue(discovery),
    testConnection: vi.fn(),
    createAccount: vi.fn(),
    updateAccount: vi.fn(),
    deleteAccount: vi.fn(),
  }
}

function renderWithClient(node: ReactNode) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(<QueryClientProvider client={queryClient}>{node}</QueryClientProvider>)
}

/** 渲染结果里不允许再出现旧版类名（前缀拆开书写，保证全仓 grep 零命中）。 */
function expectNoV7Classes(container: HTMLElement) {
  expect(container.innerHTML).not.toMatch(new RegExp(`\\b${LEGACY_V7}`))
}

beforeEach(() => {
  setLocalePreference('zh-CN')
})

afterEach(() => {
  cleanup()
  window.history.replaceState(null, '', '/')
})

describe('AccountsPage 白瓷账户卡', () => {
  it('页头「添加邮箱」是深钴蓝主按钮，退出登录是白瓷次级按钮', async () => {
    const { container } = renderWithClient(
      <AccountsPage client={fakeClient() as unknown as UnifoldClient} username="admin" onSignOut={async () => {}} />,
    )

    const add = await screen.findByRole('button', { name: '添加邮箱' })
    expect(add.className).toContain('bg-primary')
    expect(add.className).toContain('shadow-cobalt')
    expect(screen.getByRole('button', { name: '退出登录' }).className).toContain('shadow-porcelain-btn')
    expectNoV7Classes(container)
  })

  it('每个邮箱一张厚边白瓷卡，编辑/删除走白瓷次级按钮', async () => {
    const { container } = renderWithClient(
      <AccountsPage client={fakeClient() as unknown as UnifoldClient} username="admin" onSignOut={async () => {}} />,
    )

    await screen.findByText('工作邮箱')
    const card = container.querySelector('li > div')
    expect(card?.className).toContain('rounded-card')
    expect(card?.className).toContain('shadow-porcelain')
    expect(card?.className).not.toContain('border')

    const edit = screen.getByRole('button', { name: '编辑' })
    const remove = screen.getByRole('button', { name: '删除' })
    expect(edit.className).toContain('shadow-porcelain-btn')
    expect(edit.className).not.toContain('bg-primary')
    expect(remove.className).toContain('shadow-porcelain-btn')
    expect(remove.className).toContain('text-destructive')
  })

  it('编辑在居中白瓷弹窗中，不再插入账户卡', async () => {
    renderWithClient(
      <AccountsPage client={fakeClient() as unknown as UnifoldClient} username="admin" onSignOut={async () => {}} />,
    )

    fireEvent.click(await screen.findByRole('button', { name: '编辑' }))
    const dialog = screen.getByRole('dialog', { name: '编辑' })
    expect(dialog.className).toContain('shadow-porcelain-float')
    expect(dialog.className).toContain('max-h-[calc(100dvh-2rem)]')
    for (const position of ['fixed', 'left-[50%]', 'top-[50%]', 'translate-x-[-50%]', 'translate-y-[-50%]']) {
      expect(dialog.className.split(' ')).toContain(position)
    }
    expect(dialog.className).toContain('sm:max-w-lg')
    expect(dialog.closest('li')).toBeNull()
    expect(screen.getByRole('button', { name: '保存修改' }).className).toContain('bg-primary')
  })
})

describe('OAuth2ReturnNotice 浅釉提示条', () => {
  it('成功回跳是龙泉绿浅釉白瓷条', () => {
    window.history.replaceState(null, '', '/?view=accounts&oauth2=success&account=acc_1')
    renderWithClient(<OAuth2ReturnNotice />)

    const alert = screen.getByRole('alert')
    expect(alert.className).toContain('bg-success-soft')
    expect(alert.className).toContain('text-success')
    expect(alert.className).toContain('shadow-porcelain-btn')
  })

  it('失败回跳是钧红浅釉白瓷条', () => {
    window.history.replaceState(null, '', '/?view=accounts&oauth2=error&reason=exchange')
    renderWithClient(<OAuth2ReturnNotice />)

    const alert = screen.getByRole('alert')
    expect(alert.className).toContain('bg-destructive-soft')
    expect(alert.className).toContain('shadow-porcelain-btn')
  })
})

describe('AddAccountModal 白瓷向导弹窗', () => {
  it('暖墨磨砂遮罩 + 厚边白瓷弹窗，当前步是凸起瓷块', async () => {
    const { container } = renderWithClient(
      <AddAccountModal client={fakeClient() as unknown as UnifoldClient} open onClose={() => {}} />,
    )

    const overlay = screen.getByRole('dialog').parentElement
    expect(overlay?.className).toContain('backdrop-blur-[3px]')
    expect(overlay?.className).toContain('bg-[#1C1A17]/45')
    const dialog = screen.getByRole('dialog')
    expect(dialog.className).toContain('rounded-slab')
    expect(dialog.className).toContain('shadow-porcelain-float')

    const current = screen.getByText('1. 输入邮箱')
    expect(current.getAttribute('aria-current')).toBe('step')
    expect(current.className).toContain('bg-porcelain-raised')
    expect(current.className).toContain('shadow-porcelain-btn')
    expect(screen.getByText('2. 确认服务器').className).toContain('text-faint')
    expectNoV7Classes(container)
  })

  it('自动发现后：摘要走内凹暖釉槽，授权码指南是琥珀浅釉框', async () => {
    renderWithClient(
      <AddAccountModal client={fakeClient() as unknown as UnifoldClient} open onClose={() => {}} />,
    )

    fireEvent.change(screen.getByLabelText('邮箱地址'), { target: { value: 'someone@163.com' } })
    fireEvent.click(screen.getByRole('button', { name: '下一步' }))

    await screen.findByDisplayValue('imap.163.com')
    const summary = screen.getByText('识别方式：内置服务商库 · 登录时自动发送 IMAP ID（网易邮箱必需）')
      .closest('div')
    expect(summary?.className).toContain('bg-muted/55')
    expect(summary?.className).toContain('inset_0_1px_2px_0')

    const guide = screen.getByText('网易邮箱：如何开启 IMAP 并获取授权码').closest('div')
    expect(guide?.className).toContain('bg-warning-soft')
    expect(guide?.className).toContain('border-warning/30')
  })

  it('服务器字段的原生下拉复用内凹白瓷槽与青花焦点环', () => {
    expect(selectField).toContain('border-input')
    expect(selectField).toContain('bg-card')
    expect(selectField).toContain('inset_0_1px_2px_0')
    expect(selectField).toContain('focus-visible:ring-2')
    expect(selectField).toContain('focus-visible:ring-ring')
    expect(selectField).not.toContain('bg-transparent')
  })
})

describe('AddAccountOAuthButtons 白瓷浮雕按钮', () => {
  it('Google / Microsoft 都是白瓷按钮，匹配服务商抬高为凸起瓷面', async () => {
    const client = {
      listOAuth2Providers: vi.fn().mockResolvedValue({ providers: ['microsoft', 'google'] }),
      startOAuth2Authorize: vi.fn(),
    } as unknown as UnifoldClient
    render(<AddAccountOAuthButtons client={client} email="alice@gmail.com" />)

    const buttons = await screen.findAllByRole('button')
    expect(buttons[0]?.textContent).toContain('使用 Google 账号授权')
    expect(buttons[0]?.className).toContain('bg-porcelain-raised')
    expect(buttons[0]?.className).toContain('shadow-porcelain-raised')
    expect(buttons[0]?.className).not.toContain('bg-primary')
    expect(buttons[1]?.className).toContain('shadow-porcelain-btn')
    expect(buttons[1]?.className).not.toContain('bg-primary')
  })
})
