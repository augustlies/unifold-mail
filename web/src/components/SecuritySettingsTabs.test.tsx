// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  openSecurityTab,
  readSecurityTab,
  resolveSettingsLink,
  SETTINGS_ROW_GROUP,
  SETTINGS_ROW_IDS,
  writeSecurityTab,
} from './SecuritySettingsTabs'

beforeEach(() => {
  window.history.replaceState(null, '', '/security?view=security')
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('settings deep links', () => {
  it('maps the old tab ids and legacy ids to the new groups and rows', () => {
    expect(resolveSettingsLink('account')).toEqual({ group: 'account' })
    expect(resolveSettingsLink('security')).toEqual({ group: 'account' })
    expect(resolveSettingsLink('ai')).toEqual({ group: 'agent' })
    expect(resolveSettingsLink('backup')).toEqual({ group: 'data' })
    expect(resolveSettingsLink('totp')).toEqual({ group: 'account', row: 'totp' })
    expect(resolveSettingsLink('audit')).toEqual({ group: 'account', row: 'audit' })
    expect(resolveSettingsLink('tokens')).toEqual({ group: 'agent', row: 'tokens' })
    expect(resolveSettingsLink('approvals')).toEqual({ group: 'agent', row: 'approvals' })
    expect(resolveSettingsLink('translate')).toEqual({ group: 'reading', row: 'translateModel' })
  })

  it('accepts every group id and every row id, and rejects unknown values', () => {
    for (const group of ['appearance', 'reading', 'mailboxes', 'agent', 'account', 'data'] as const) {
      expect(resolveSettingsLink(group)).toEqual({ group })
    }
    // `mailboxes` 既是分组 id 也是行 id：按分组解析（该行是跳转动作，没有对话框）。
    for (const row of SETTINGS_ROW_IDS.filter((id) => id !== 'mailboxes')) {
      expect(resolveSettingsLink(row)).toEqual({ group: SETTINGS_ROW_GROUP[row], row })
    }
    expect(resolveSettingsLink('unknown')).toBeNull()
    expect(resolveSettingsLink('')).toBeNull()
    expect(resolveSettingsLink(null)).toBeNull()
  })

  it('readSecurityTab reads ?tab= from a search string', () => {
    expect(readSecurityTab('?view=security&tab=tokens')).toEqual({ group: 'agent', row: 'tokens' })
    expect(readSecurityTab('?view=security')).toBeNull()
  })

  it('writeSecurityTab keeps the other query params and does not add history', () => {
    const before = window.history.length
    writeSecurityTab('skin')
    expect(window.location.pathname).toBe('/security')
    expect(window.location.search).toBe('?view=security&tab=skin')
    expect(window.history.length).toBe(before)
  })

  it('openSecurityTab writes the id and dispatches popstate', () => {
    const onPop = vi.fn(() => new URLSearchParams(window.location.search).get('tab'))
    window.addEventListener('popstate', onPop)
    openSecurityTab('ai')
    window.removeEventListener('popstate', onPop)
    expect(onPop).toHaveBeenCalledTimes(1)
    expect(onPop.mock.results[0]?.value).toBe('ai')
  })
})
