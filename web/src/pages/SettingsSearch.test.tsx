// @vitest-environment jsdom
import { cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setLocalePreference } from '../appI18n'
import { matchSettingsRows } from '../components/settings/settingsCatalog'
import { fakeServer, renderSettings } from '../testing/settingsPageKit'

beforeEach(() => {
  window.history.replaceState(null, '', '/?view=security')
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  setLocalePreference('zh-CN')
})

function visibleRows(): string[] {
  return Array.from(document.querySelectorAll<HTMLElement>('[data-settings-row]')).map((el) => el.dataset.settingsRow ?? '')
}

function typeQuery(value: string) {
  fireEvent.change(screen.getByRole('searchbox'), { target: { value } })
}

describe('matchSettingsRows 中英文都能搜', () => {
  it.each([
    ['skin', 'skin'],
    ['皮肤', 'skin'],
    ['万圣节', 'skin'],
    ['kiroween', 'skin'],
    ['token', 'tokens'],
    ['令牌', 'tokens'],
    ['免确认', 'tokens'],
    ['password', 'password'],
    ['密码', 'password'],
    ['2fa', 'totp'],
    ['dark', 'theme'],
    ['audit', 'audit'],
  ])('「%s」命中 %s', (query, row) => {
    expect(matchSettingsRows(query).has(row as never)).toBe(true)
  })

  it('「翻译」与「translate」都命中翻译两行，且不命中密码', () => {
    for (const query of ['翻译', 'translate', 'TRANSLATE']) {
      const hits = matchSettingsRows(query)
      expect(hits.has('translateModel')).toBe(true)
      expect(hits.has('translateTarget')).toBe(true)
      expect(hits.has('password')).toBe(false)
    }
  })

  it('多个词需同时命中；空查询返回全部行', () => {
    expect([...matchSettingsRows('backup snapshot')]).toEqual(['backupSnapshot'])
    expect(matchSettingsRows('   ').size).toBe(20)
  })
})

describe('设置页搜索框', () => {
  it('输入过滤行与分组，Esc 清空恢复全部', () => {
    renderSettings(fakeServer().client)
    const all = visibleRows()

    typeQuery('皮肤')
    expect(visibleRows()).toEqual(['skin'])
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual(['外观'])

    fireEvent.keyDown(screen.getByRole('searchbox'), { key: 'Escape' })
    expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('')
    expect(visibleRows()).toEqual(all)
  })

  it('英文界面下照样能用中文词搜，界面为中文时也能用英文词搜', () => {
    setLocalePreference('en-US')
    renderSettings(fakeServer().client)
    typeQuery('令牌')
    expect(visibleRows()).toEqual(['tokens'])
    cleanup()

    setLocalePreference('zh-CN')
    renderSettings(fakeServer().client)
    typeQuery('token')
    expect(visibleRows()).toEqual(['tokens'])
  })

  it('没有匹配时显示空状态，清除按钮恢复列表', () => {
    renderSettings(fakeServer().client)
    typeQuery('zzzz')
    expect(visibleRows()).toEqual([])
    expect(screen.getByRole('status').textContent).toContain('没有找到与「zzzz」相关的设置')
    fireEvent.click(screen.getByRole('button', { name: '清除搜索' }))
    expect(visibleRows().length).toBeGreaterThan(0)
  })
})
