/**
 * 设置页深链接（ST-01）：设置页改为分组紧凑列表后，`?tab=` 不再指向标签，
 * 而是指向一个分组或一行；文件名沿用旧名，外部调用方（收件箱、翻译面板）的 import 不用改。
 */

/** 设置页的六个分组，顺序即页面顺序。 */
export const SETTINGS_GROUP_IDS = ['appearance', 'reading', 'mailboxes', 'agent', 'account', 'data'] as const
export type SettingsGroupId = (typeof SETTINGS_GROUP_IDS)[number]

/** 每一行的 id（也可直接写进 `?tab=`）。 */
export const SETTINGS_ROW_IDS = [
  'skin', 'theme', 'language',
  'translateTarget', 'translateModel', 'notifications',
  'mailboxes', 'addMailbox',
  'aiClassify', 'senderRules', 'tokens', 'approvals',
  'username', 'password', 'totp', 'sessions', 'audit', 'signOut',
  'backupTransfer', 'backupSnapshot',
] as const
export type SettingsRowId = (typeof SETTINGS_ROW_IDS)[number]

/** 旧版标签页 id 与更早的旧 id：继续可用。 */
export type LegacySecurityTabId = 'account' | 'security' | 'ai' | 'backup' | 'totp' | 'tokens' | 'approvals' | 'audit'

/** `openSecurityTab` 接受的全部值。 */
export type SecurityTabId = SettingsGroupId | SettingsRowId | LegacySecurityTabId | 'translate'

export interface SettingsTarget {
  group: SettingsGroupId
  /** 指向具体一行时给出；该行若是对话框行，页面会直接打开它。 */
  row?: SettingsRowId
}

export const SECURITY_TAB_QUERY_KEY = 'tab'

const LEGACY_LINKS: Record<string, SettingsTarget> = {
  security: { group: 'account' },
  ai: { group: 'agent' },
  backup: { group: 'data' },
  translate: { group: 'reading', row: 'translateModel' },
}

/** 每行所属分组（catalog 与深链接共用，避免两处各写一份）。 */
export const SETTINGS_ROW_GROUP: Record<SettingsRowId, SettingsGroupId> = {
  skin: 'appearance', theme: 'appearance', language: 'appearance',
  translateTarget: 'reading', translateModel: 'reading', notifications: 'reading',
  mailboxes: 'mailboxes', addMailbox: 'mailboxes',
  aiClassify: 'agent', senderRules: 'agent', tokens: 'agent', approvals: 'agent',
  username: 'account', password: 'account', totp: 'account', sessions: 'account', audit: 'account', signOut: 'account',
  backupTransfer: 'data', backupSnapshot: 'data',
}

function isGroupId(value: string): value is SettingsGroupId {
  return (SETTINGS_GROUP_IDS as readonly string[]).includes(value)
}

function isRowId(value: string): value is SettingsRowId {
  return (SETTINGS_ROW_IDS as readonly string[]).includes(value)
}

/** 把 `?tab=` 的值（新分组 / 行 id、旧标签 id、旧 id）解析成分组与可选的行；不认识返回 null。 */
export function resolveSettingsLink(value: string | null | undefined): SettingsTarget | null {
  if (!value) return null
  if (value in LEGACY_LINKS) return LEGACY_LINKS[value] ?? null
  if (isGroupId(value)) return { group: value }
  if (isRowId(value)) return { group: SETTINGS_ROW_GROUP[value], row: value }
  return null
}

/** 读 URL 上的 `?tab=`；缺失或非法返回 null（页面停在顶部）。 */
export function readSecurityTab(search: string): SettingsTarget | null {
  return resolveSettingsLink(new URLSearchParams(search).get(SECURITY_TAB_QUERY_KEY))
}

/** 把 id 写回 URL（replaceState，不新增历史记录），保留其它 query 参数。 */
export function writeSecurityTab(tab: SecurityTabId): void {
  if (typeof window === 'undefined') return
  const url = new URL(window.location.href)
  url.searchParams.set(SECURITY_TAB_QUERY_KEY, tab)
  window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`)
}

/** 从页面任意位置跳到设置页的某个分组或某一行：写 URL 后派发 popstate。 */
export function openSecurityTab(tab: SecurityTabId): void {
  if (typeof window === 'undefined') return
  writeSecurityTab(tab)
  window.dispatchEvent(new PopStateEvent('popstate'))
}
