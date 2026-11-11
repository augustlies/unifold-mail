// @vitest-environment jsdom
import { UnifoldApiError, UnifoldClient } from '@unifold/shared'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setLocalePreference } from '../appI18n'
import { describeError, SECURITY_CHOICES, SOURCE_LABEL_KEYS } from './AddAccountModalForm'
import { ServerFields } from './AddAccountModalServerFields'
import { SECURITY_TABS, SecuritySettingsTabs } from './SecuritySettingsTabs'

const CJK = /[\u4e00-\u9fa5]/

function fakeClient() {
  const fetch = vi.fn(async () =>
    new Response(JSON.stringify({ data: { approvals: [] }, error: null }), {
      status: 200, headers: { 'Content-Type': 'application/json' },
    }),
  )
  return new UnifoldClient({ fetch: fetch as typeof globalThis.fetch })
}

function renderTabs() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={queryClient}>
      <SecuritySettingsTabs client={fakeClient()} totpPanel={<p>totp panel</p>} />
    </QueryClientProvider>,
  )
}

function renderServerFields(kind: 'imap' | 'smtp') {
  return render(
    <ServerFields
      kind={kind}
      title={kind.toUpperCase()}
      server={{ host: 'imap.163.com', port: '993', security: 'tls', username: 'someone@163.com' }}
      disabled={false}
      onChange={() => {}}
    />,
  )
}

beforeEach(() => {
  window.history.replaceState(null, '', '/security')
})

afterEach(() => {
  cleanup()
  setLocalePreference('zh-CN')
})

describe('SecuritySettingsTabs 双语化', () => {
  it('SECURITY_TABS 只存词典 key，不再内联中文', () => {
    expect(SECURITY_TABS.map((tab) => tab.id)).toEqual(['totp', 'tokens', 'approvals', 'audit', 'backup'])
    for (const tab of SECURITY_TABS) {
      expect(tab.labelKey).toBe(`securityTabs.${tab.id}`)
      expect(tab.labelKey).not.toMatch(CJK)
    }
  })

  it('zh-CN 下标签栏与无障碍名称显示中文', () => {
    const page = renderTabs()

    expect(screen.getByRole('tablist', { name: '安全中心' })).toBeTruthy()
    expect(screen.getAllByRole('tab').map((item) => item.textContent)).toEqual([
      '两步验证 (TOTP)', 'AI 令牌管理', '发信待确认审批', '安全审计日志', '备份与恢复',
    ])
    expect(page.container.textContent).toMatch(CJK)
  })

  it('en-US 下标签栏显示英文且不再出现中文', () => {
    setLocalePreference('en-US')
    const page = renderTabs()

    expect(screen.getByRole('tablist', { name: 'Security center' })).toBeTruthy()
    expect(screen.getAllByRole('tab').map((item) => item.textContent)).toEqual([
      'Two-step verification (TOTP)', 'AI tokens', 'Send approvals', 'Security audit log',
      'Backup & restore',
    ])
    expect(page.container.textContent).not.toMatch(CJK)
  })
})

describe('AddAccountModalServerFields 双语化', () => {
  it('zh-CN 下服务器字段标签与加密方式选项显示中文', () => {
    const page = renderServerFields('imap')

    expect(screen.getByLabelText('IMAP 主机')).toBeTruthy()
    expect(screen.getByLabelText('IMAP 端口')).toBeTruthy()
    expect(screen.getByLabelText('IMAP 加密方式')).toBeTruthy()
    expect(screen.getByLabelText('IMAP 用户名')).toBeTruthy()
    const options = Array.from(page.container.querySelectorAll('option')).map((item) => item.textContent)
    expect(options).toEqual(['SSL/TLS（推荐）', 'STARTTLS', '不加密'])
  })

  it('en-US 下服务器字段标签与加密方式选项显示英文且不再出现中文', () => {
    setLocalePreference('en-US')
    const page = renderServerFields('smtp')

    expect(screen.getByLabelText('SMTP host')).toBeTruthy()
    expect(screen.getByLabelText('SMTP port')).toBeTruthy()
    expect(screen.getByLabelText('SMTP encryption')).toBeTruthy()
    expect(screen.getByLabelText('SMTP username')).toBeTruthy()
    const options = Array.from(page.container.querySelectorAll('option')).map((item) => item.textContent)
    expect(options).toEqual(['SSL/TLS (recommended)', 'STARTTLS', 'No encryption'])
    expect(page.container.textContent).not.toMatch(CJK)
  })

  it('切换加密方式仍把值回传给父组件', () => {
    const onChange = vi.fn()
    render(
      <ServerFields
        kind="imap"
        title="IMAP"
        server={{ host: 'imap.163.com', port: '993', security: 'tls', username: '' }}
        disabled={false}
        onChange={onChange}
      />,
    )
    fireEvent.change(screen.getByLabelText('IMAP 加密方式'), { target: { value: 'starttls' } })
    expect(onChange).toHaveBeenCalledWith({ security: 'starttls' })
  })
})

describe('AddAccountModalForm 双语化', () => {
  it('SECURITY_CHOICES 与 SOURCE_LABEL_KEYS 只存词典 key', () => {
    expect(SECURITY_CHOICES.map(([value, key]) => [value, key])).toEqual([
      ['tls', 'accounts.security.tls'],
      ['starttls', 'accounts.security.starttls'],
      ['none', 'accounts.security.none'],
    ])
    expect(SOURCE_LABEL_KEYS).toEqual({
      builtin: 'accounts.source.builtin',
      ispdb: 'accounts.source.ispdb',
      mx: 'accounts.source.mx',
    })
  })

  it('describeError 按错误码取词，未知错误回退后端消息', () => {
    const apiError = (code: string, status: number, message: string) =>
      new UnifoldApiError(code, message, status)

    expect(describeError(apiError('INVALID_EMAIL', 400, 'bad'))).toBe('邮箱地址格式不正确，请检查后重试。')
    expect(describeError(apiError('DISCOVERY_FAILED', 422, 'nope')))
      .toBe('自动发现失败，请展开「高级设置」手动填写收发信服务器。')
    expect(describeError(apiError('UNAUTHORIZED', 401, 'expired'))).toBe('登录状态已过期，请重新登录。')
    expect(describeError(apiError('RATE_LIMITED', 429, 'slow down'))).toBe('尝试次数过多，请稍后再试。')
    expect(describeError(apiError('SOMETHING_ELSE', 500, '后端原文'))).toBe('后端原文')
    expect(describeError(new Error('boom'))).toBe('网络异常，请确认服务已启动。')

    setLocalePreference('en-US')
    expect(describeError(apiError('INVALID_EMAIL', 400, 'bad'))).toBe(
      'That email address is not valid. Check it and try again.',
    )
    expect(describeError(new Error('boom'))).toBe('Network error. Is the service running?')
  })
})
