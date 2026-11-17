import { resources } from '@unifold/shared/i18n'
import {
  SETTINGS_GROUP_IDS,
  SETTINGS_ROW_GROUP,
  SETTINGS_ROW_IDS,
  type SettingsGroupId,
  type SettingsRowId,
} from '../SecuritySettingsTabs'

/**
 * 一行的交互方式：`inline` 行内控件（皮肤/亮暗/语言/只读值）、`dialog` 点开小对话框、
 * `action` 直接执行（跳转、退出、开启通知、打开添加邮箱）。
 */
export type SettingsRowKind = 'inline' | 'dialog' | 'action'

/** 行尾动作文案：`settingsList.actions.*`。 */
export type SettingsActionKey = 'change' | 'manage' | 'view' | 'add' | 'enable' | 'signOut' | 'setUp'

export interface SettingsRowDef {
  id: SettingsRowId
  group: SettingsGroupId
  kind: SettingsRowKind
  /** 对话框宽度：列表类用宽的。 */
  size?: 'narrow' | 'wide'
  action?: SettingsActionKey
  /** 对话框里唯一的一句防误操作提示（词典 key）。 */
  hintKey?: string
}

const ROWS: Record<SettingsRowId, Omit<SettingsRowDef, 'id' | 'group'>> = {
  skin: { kind: 'inline' },
  theme: { kind: 'inline' },
  language: { kind: 'inline' },
  translateTarget: { kind: 'inline' },
  translateModel: { kind: 'dialog', size: 'wide', action: 'manage' },
  notifications: { kind: 'action', action: 'enable' },
  mailboxes: { kind: 'action', action: 'manage' },
  addMailbox: { kind: 'action', action: 'add' },
  aiClassify: { kind: 'dialog', size: 'wide', action: 'manage' },
  senderRules: { kind: 'dialog', size: 'wide', action: 'manage' },
  tokens: { kind: 'dialog', size: 'wide', action: 'manage' },
  approvals: { kind: 'dialog', size: 'wide', action: 'view' },
  username: { kind: 'dialog', size: 'narrow', action: 'change' },
  password: { kind: 'dialog', size: 'narrow', action: 'change', hintKey: 'security.password.intro' },
  totp: { kind: 'dialog', size: 'narrow', action: 'setUp' },
  sessions: { kind: 'dialog', size: 'narrow', action: 'manage', hintKey: 'security.password.revokeHint' },
  audit: { kind: 'dialog', size: 'wide', action: 'view' },
  signOut: { kind: 'action', action: 'signOut' },
  backupTransfer: { kind: 'dialog', size: 'wide', action: 'manage' },
  backupSnapshot: { kind: 'dialog', size: 'narrow', action: 'manage' },
}

export const SETTINGS_ROWS: readonly SettingsRowDef[] = SETTINGS_ROW_IDS.map((id) => ({
  id,
  group: SETTINGS_ROW_GROUP[id],
  ...ROWS[id],
}))

export const SETTINGS_GROUPS: readonly SettingsGroupId[] = SETTINGS_GROUP_IDS

export function settingsRow(id: SettingsRowId): SettingsRowDef {
  return SETTINGS_ROWS.find((row) => row.id === id) as SettingsRowDef
}

export function rowsInGroup(group: SettingsGroupId): SettingsRowDef[] {
  return SETTINGS_ROWS.filter((row) => row.group === group)
}

type Catalog = Record<string, unknown>

function lookup(catalog: Catalog, path: string): string {
  let node: unknown = catalog
  for (const part of path.split('.')) {
    if (!node || typeof node !== 'object') return ''
    node = (node as Catalog)[part]
  }
  return typeof node === 'string' ? node : ''
}

/** 每行的搜索文本：行名 + 分组名 + 关键词，中英两份词典都收，跟当前界面语言无关。 */
const SEARCH_INDEX: ReadonlyMap<SettingsRowId, string> = new Map(
  SETTINGS_ROWS.map((row) => {
    const parts = Object.values(resources).flatMap(({ translation }) => {
      const catalog = translation as unknown as Catalog
      return [
        lookup(catalog, `settingsList.rows.${row.id}`),
        lookup(catalog, `settingsList.groups.${row.group}`),
        lookup(catalog, `settingsList.keywords.${row.id}`),
      ]
    })
    return [row.id, parts.join(' ').toLowerCase()]
  }),
)

/** 按空白切词，每个词都出现在该行的搜索文本里才算命中；空查询回全部行。 */
export function matchSettingsRows(query: string): Set<SettingsRowId> {
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const hits = new Set<SettingsRowId>()
  for (const row of SETTINGS_ROWS) {
    const text = SEARCH_INDEX.get(row.id) ?? ''
    if (tokens.every((token) => text.includes(token))) hits.add(row.id)
  }
  return hits
}
