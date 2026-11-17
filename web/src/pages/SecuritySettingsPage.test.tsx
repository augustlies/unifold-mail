// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openSecurityTab } from '../components/SecuritySettingsTabs'
import {
  APPROVALS,
  AUDIT,
  extraCalls,
  fakeServer,
  LIST_ROUTES,
  ok,
  renderSettings,
  stubAIClient,
  TOKENS,
} from '../testing/settingsPageKit'

const TOTP_SETUP = 'POST /api/v1/auth/totp/setup'

function row(name: RegExp): HTMLElement {
  return screen.getByRole('button', { name })
}

function search(): string {
  return window.location.search
}

beforeEach(() => {
  window.history.replaceState(null, '', '/?view=security')
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('SecuritySettingsPage 分组紧凑列表', () => {
  it('一页显示六个分组，没有标签栏，加载时只请求行内计数，不请求审计与对话框内容', async () => {
    const server = fakeServer()
    renderSettings(server.client)

    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('设置')
    expect(screen.queryByRole('tablist')).toBeNull()
    expect(screen.getAllByRole('heading', { level: 2 }).map((item) => item.textContent)).toEqual([
      '外观', '阅读与翻译', '邮箱账号', 'AI 助手与审批', '账号与安全', '数据与备份',
    ])
    // 旧版每个标签的说明段落不再出现
    expect(screen.queryByText('管理登录用户名、密码、界面外观与当前会话。')).toBeNull()

    // 行内快捷控件：亮暗三档与皮肤两档
    expect(screen.getByRole('button', { name: '浅色' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '万圣节 Kiroween' })).toBeTruthy()

    // 当前值：用户名、邮箱数、分类状态、翻译模型
    expect(await screen.findByText('2 个邮箱')).toBeTruthy()
    expect(screen.getByText('已开启 · gpt-4o-mini')).toBeTruthy()
    expect(within(screen.getByTestId('settings-group-reading')).getByText('未配置')).toBeTruthy()
    expect(screen.getByText('跟随界面语言 · 简体中文')).toBeTruthy()
    expect(row(/登录用户名/).textContent).toContain('admin')

    expect(await screen.findByText('无待审批')).toBeTruthy()
    expect(row(/发件人分类规则/).textContent).toContain('0 条')
    expect(row(/AI 访问令牌/).textContent).toContain('0 个')
    expect(extraCalls(server.calls)).toEqual([])
    expect(server.calls).not.toContain(AUDIT)
  })

  it('行内显示发件人规则数、有效令牌数与待审批数；登录设备与两步验证没有读取接口，不显示值', async () => {
    const token = (id: string, revoked: number | null) => ({ id, name: id, token_prefix: 'gy_pat_x', permission_level: 'read',
      allowed_account_ids: [], require_send_approval: true, daily_send_limit: 0, expires_at: null, last_used_at: null,
      revoked_at: revoked, created_at: 1, user_id: 'u' })
    const server = fakeServer({
      'GET /api/v1/sender-rules': [ok({ rules: [{ id: 'r1' }, { id: 'r2' }] })],
      [TOKENS]: [ok({ tokens: [token('a', null), token('b', null), token('c', 5)] })],
      'GET /api/v1/approvals?status=pending&limit=200': [ok({ approvals: [{ id: 'x' }] })],
    })
    renderSettings(server.client)

    expect(await screen.findByText('1 条待审批')).toBeTruthy()
    expect(row(/发件人分类规则/).textContent).toContain('2 条')
    expect(row(/AI 访问令牌/).textContent).toContain('2 个')
    expect(row(/登录设备/).textContent).toBe('登录设备管理')
    expect(row(/两步验证/).textContent).toBe('两步验证设置')
  })

  it('点「AI 访问令牌」打开对话框，才请求令牌并写 ?tab=tokens；关掉回到分组 id 并把焦点还给该行', async () => {
    const server = fakeServer(LIST_ROUTES)
    renderSettings(server.client)

    const tokensRow = row(/AI 访问令牌/)
    tokensRow.focus()
    fireEvent.click(tokensRow)
    const dialog = await screen.findByRole('dialog', { name: 'AI 访问令牌' })
    expect(await within(dialog).findByText('还没有 AI 令牌')).toBeTruthy()
    expect(server.calls).toContain(TOKENS)
    expect(search()).toBe('?view=security&tab=tokens')

    fireEvent.keyDown(dialog, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(search()).toBe('?view=security&tab=agent')
    await waitFor(() => expect(document.activeElement).toBe(row(/AI 访问令牌/)))
  })

  it('发信审批记录、审计日志与登录设备都能从行打开', async () => {
    const server = fakeServer(LIST_ROUTES)
    renderSettings(server.client)

    fireEvent.click(row(/发信审批记录/))
    expect(await screen.findByText('没有待确认的发信请求')).toBeTruthy()
    expect(server.calls).toContain(APPROVALS)
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

    fireEvent.click(row(/安全审计日志/))
    expect(await screen.findByText('暂无审计记录')).toBeTruthy()
    expect(server.calls).toContain(AUDIT)
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

    fireEvent.click(row(/登录设备/))
    const dialog = await screen.findByRole('dialog', { name: '登录设备' })
    expect(within(dialog).getByRole('button', { name: '登出所有设备' })).toBeTruthy()
  })

  it('旧 ?tab=totp 打开两步验证对话框，?tab=approvals 打开审批对话框，?tab=security 只定位分组', async () => {
    window.history.replaceState(null, '', '/?view=security&tab=totp')
    renderSettings(fakeServer().client)
    expect(await screen.findByRole('dialog', { name: '两步验证' })).toBeTruthy()
    expect(screen.getByTestId('settings-group-account').dataset.highlighted).toBe('true')
    cleanup()

    window.history.replaceState(null, '', '/?view=security&tab=approvals')
    renderSettings(fakeServer(LIST_ROUTES).client)
    expect(await screen.findByText('没有待确认的发信请求')).toBeTruthy()
    expect(screen.getByTestId('settings-group-agent').dataset.highlighted).toBe('true')
    cleanup()

    window.history.replaceState(null, '', '/?view=security&tab=security')
    renderSettings(fakeServer().client)
    expect(screen.getByTestId('settings-group-account').dataset.highlighted).toBe('true')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('非法 ?tab= 不高亮也不开对话框', () => {
    window.history.replaceState(null, '', '/?view=security&tab=unknown')
    renderSettings(fakeServer().client)
    expect(document.querySelector('[data-highlighted]')).toBeNull()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('页面已打开时 openSecurityTab 也能跳到翻译模型对话框', async () => {
    const server = fakeServer()
    stubAIClient(server.client)
    renderSettings(server.client)

    act(() => openSecurityTab('translate'))
    const dialog = await screen.findByRole('dialog', { name: '翻译模型' })
    expect(await within(dialog).findByText('翻译')).toBeTruthy()
    expect(screen.getByTestId('settings-group-reading').dataset.highlighted).toBe('true')
  })

  it('不在设置页挂载全局审批横幅（已移至 App 外壳）', () => {
    const server = fakeServer()
    renderSettings(server.client)
    expect(server.client.subscribeEvents).not.toHaveBeenCalled()
    expect(screen.queryByTestId('approval-toast')).toBeNull()
  })

  it('两步验证绑定与退出登录仍可交互（回归）', async () => {
    const server = fakeServer({
      [TOTP_SETUP]: [
        ok({
          setup_ticket: 'ticket-1',
          secret: 'JBSWY3DPEHPK3PXP',
          otpauth_uri: 'otpauth://totp/Unifold:admin?secret=JBSWY3DPEHPK3PXP',
        }),
      ],
    })
    const { onSignOut } = renderSettings(server.client)

    fireEvent.click(row(/^退出登录/))
    expect(onSignOut).toHaveBeenCalledTimes(1)

    fireEvent.click(row(/两步验证/))
    const dialog = await screen.findByRole('dialog', { name: '两步验证' })
    fireEvent.click(within(dialog).getByText('开始绑定'))
    expect(await within(dialog).findByText('JBSWY3DPEHPK3PXP')).toBeTruthy()
    expect(server.calls).toContain(TOTP_SETUP)
    expect(within(dialog).getByLabelText('输入验证器显示的 6 位动态码')).toBeTruthy()
  })

  it('新邮件通知行：未授权时「开启」请求权限，不传 notifications 时不显示', () => {
    const requestPermission = vi.fn().mockResolvedValue('granted')
    renderSettings(fakeServer().client, { permission: 'default', requestPermission })
    fireEvent.click(row(/新邮件通知/))
    expect(requestPermission).toHaveBeenCalledTimes(1)
    cleanup()

    renderSettings(fakeServer().client, { permission: 'denied', requestPermission })
    expect(screen.getByText('已被浏览器拒绝')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /新邮件通知/ })).toBeNull()
    cleanup()

    renderSettings(fakeServer().client)
    expect(screen.queryByText('新邮件通知')).toBeNull()
  })

  it('「已连接的邮箱 › 管理」切到邮箱账号视图，「添加邮箱」打开添加邮箱对话框', () => {
    const onPop = vi.fn()
    window.addEventListener('popstate', onPop)
    renderSettings(fakeServer().client)

    fireEvent.click(row(/已连接的邮箱/))
    expect(new URLSearchParams(search()).get('view')).toBe('accounts')
    expect(onPop).toHaveBeenCalled()
    window.removeEventListener('popstate', onPop)

    fireEvent.click(row(/添加邮箱/))
    expect(screen.getByRole('dialog', { name: '添加邮箱' })).toBeTruthy()
  })
})
