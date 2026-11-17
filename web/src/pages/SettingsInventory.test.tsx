// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SettingsRowId } from '../components/SecuritySettingsTabs'
import { SETTINGS_ROWS } from '../components/settings/settingsCatalog'
import { fakeServer, LIST_ROUTES, renderSettings, stubAIClient } from '../testing/settingsPageKit'

/**
 * ST-01 盘点：旧设置页（四个标签）里的每一项，在新列表里都能从某一行找到并看到它原来的控件。
 * `inDialog` 为 true 时先点开该行的对话框再检查。
 */
const INVENTORY: ReadonlyArray<{ item: string; row: SettingsRowId; inDialog: boolean; expectText: string | RegExp }> = [
  { item: 'I1 新邮件通知', row: 'notifications', inDialog: false, expectText: '开启' },
  { item: 'I2 界面语言', row: 'language', inDialog: false, expectText: '简体中文' },
  { item: 'I3 改用户名', row: 'username', inDialog: true, expectText: '修改用户名' },
  { item: 'I4 改密码', row: 'password', inDialog: true, expectText: '修改登录密码' },
  { item: 'I5 亮暗主题', row: 'theme', inDialog: false, expectText: '墨釉（深色）' },
  { item: 'I6 皮肤', row: 'skin', inDialog: false, expectText: '万圣节 Kiroween' },
  { item: 'I7 退出登录', row: 'signOut', inDialog: false, expectText: '退出' },
  { item: 'I8 两步验证', row: 'totp', inDialog: true, expectText: '开始绑定' },
  { item: 'I9 登出所有设备', row: 'sessions', inDialog: true, expectText: '登出所有设备' },
  { item: 'I10 审计日志', row: 'audit', inDialog: true, expectText: '暂无审计记录' },
  { item: 'I11–I13 AI 分类（配置/开关/重新分类）', row: 'aiClassify', inDialog: true, expectText: '自动给新邮件分类' },
  { item: 'I14 翻译模型', row: 'translateModel', inDialog: true, expectText: '读信时一键翻译，用聊天模型' },
  { item: 'I15 今日用量', row: 'translateModel', inDialog: true, expectText: '今天已用 3 次' },
  { item: 'I16 发件人规则', row: 'senderRules', inDialog: true, expectText: '还没有规则' },
  { item: 'I17 AI 令牌', row: 'tokens', inDialog: true, expectText: '还没有 AI 令牌' },
  { item: 'I18 发信审批', row: 'approvals', inDialog: true, expectText: '没有待确认的发信请求' },
  { item: 'I19 配置迁移包', row: 'backupTransfer', inDialog: true, expectText: '导出配置迁移包' },
  { item: 'I20 整库快照', row: 'backupSnapshot', inDialog: true, expectText: /必须分开保管/ },
  { item: 'I21 当前用户名', row: 'username', inDialog: false, expectText: 'admin' },
]

beforeEach(() => {
  window.history.replaceState(null, '', '/?view=security')
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function rowElement(id: SettingsRowId): HTMLElement {
  const el = document.querySelector<HTMLElement>(`[data-settings-row="${id}"]`)
  if (!el) throw new Error(`row ${id} not rendered`)
  return el
}

describe('设置盘点：旧设置页每一项都能从新列表的某一行找到', () => {
  it('每一行都渲染出来（含通知行），且每行都在盘点表或新增入口里', () => {
    renderSettings(fakeServer().client, { permission: 'default', requestPermission: vi.fn() })
    for (const row of SETTINGS_ROWS) expect(rowElement(row.id)).toBeTruthy()
    const covered = new Set<SettingsRowId>([
      ...INVENTORY.map((entry) => entry.row),
      // 新增的入口：邮箱管理、添加邮箱、翻译目标语言（见 requirements.md 映射表末三行）
      'mailboxes', 'addMailbox', 'translateTarget',
    ])
    expect(SETTINGS_ROWS.filter((row) => !covered.has(row.id))).toEqual([])
  })

  for (const entry of INVENTORY) {
    it(`${entry.item} → ${entry.row}`, async () => {
      const server = fakeServer(LIST_ROUTES)
      stubAIClient(server.client)
      renderSettings(server.client, { permission: 'default', requestPermission: vi.fn() })
      const row = rowElement(entry.row)
      if (!entry.inDialog) {
        await waitFor(() => expect(row.textContent).toMatch(entry.expectText))
        return
      }
      fireEvent.click(within(row).getByRole('button'))
      const dialog = await screen.findByRole('dialog')
      expect(await within(dialog).findAllByText(entry.expectText)).not.toHaveLength(0)
    })
  }
})
