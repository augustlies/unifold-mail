// @vitest-environment jsdom
import { UnifoldApiError } from '@unifold/shared'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setLocalePreference, t } from '../appI18n'
import { describeError, SECURITY_CHOICES } from './AddAccountModalForm'
import { ServerFields } from './AddAccountModalServerFields'
import { SETTINGS_ROWS } from './settings/settingsCatalog'
import { fakeServer, renderSettings } from '../testing/settingsPageKit'

const CJK = /[\u4e00-\u9fa5]/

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

describe('设置页双语化', () => {
  it('SETTINGS_ROWS 只存 id，文案全部来自 settingsList.* 且中英对称', () => {
    for (const row of SETTINGS_ROWS) {
      expect(row.id).not.toMatch(CJK)
      expect(t(`settingsList.rows.${row.id}`)).toMatch(CJK)
    }
    setLocalePreference('en-US')
    for (const row of SETTINGS_ROWS) {
      expect(t(`settingsList.rows.${row.id}`)).not.toMatch(CJK)
      expect(t(`settingsList.keywords.${row.id}`)).not.toMatch(CJK)
    }
  })

  it('zh-CN 下分组标题与行名显示中文', () => {
    renderSettings(fakeServer().client)
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('设置')
    expect(screen.getAllByRole('heading', { level: 2 }).map((item) => item.textContent)).toEqual([
      '外观', '阅读与翻译', '邮箱账号', 'AI 助手与审批', '账号与安全', '数据与备份',
    ])
    expect(screen.getByRole('searchbox', { name: '搜索设置' })).toBeTruthy()
  })

  it('en-US 下分组标题、行名与行尾动作显示英文且不再出现中文', () => {
    setLocalePreference('en-US')
    const page = renderSettings(fakeServer().client)
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Settings')
    expect(screen.getAllByRole('heading', { level: 2 }).map((item) => item.textContent)).toEqual([
      'Appearance', 'Reading & translation', 'Mail accounts', 'AI agent & approvals', 'Account & security', 'Data & backup',
    ])
    // 语言下拉里的「简体中文」按规矩始终显示原文，其余文字不得出现中文。
    const text = Array.from(page.container.querySelectorAll('li'))
      .filter((item) => item.dataset.settingsRow !== 'language')
      .map((item) => item.textContent)
      .join(' ')
    expect(text).not.toMatch(CJK)
    expect(screen.getByRole('searchbox', { name: 'Search settings' })).toBeTruthy()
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
  it('SECURITY_CHOICES 只存词典 key', () => {
    expect(SECURITY_CHOICES.map(([value, key]) => [value, key])).toEqual([
      ['tls', 'accounts.security.tls'],
      ['starttls', 'accounts.security.starttls'],
      ['none', 'accounts.security.none'],
    ])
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
