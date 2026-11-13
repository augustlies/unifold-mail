import { UnifoldApiError } from '@unifold/shared'
import { t } from '../appI18n'

export type Security = 'tls' | 'starttls' | 'none'
export type ServerWire = { host: string; port?: number; security?: Security; username?: string }

export interface ServerForm { host: string; port: string; security: Security; username: string }

export interface WizardForm {
  displayName: string; color: string; imap: ServerForm; smtp: ServerForm
  sendImapId: boolean; receiveOnly: boolean; syncDays: number; credential: string
}

/** 与 database 的默认色标一致：供用户给每个邮箱挑一个专属颜色。 */
export const ACCOUNT_COLORS = [
  '#3B82F6', '#4F46E5', '#10B981', '#F59E0B', '#EF4444', '#8B5CF6', '#EC4899', '#14B8A6']

/** 首次同步天数选项：[天数, 词典 key]（取词在渲染处完成）。 */
export const SYNC_CHOICES: Array<[number, string]> = [
  [30, 'accounts.syncChoice.days30'], [90, 'accounts.syncChoice.days90'],
  [365, 'accounts.syncChoice.year1'], [0, 'accounts.syncChoice.all'],
]
/** 加密方式选项：[值, 词典 key]（取词在渲染处完成）。 */
export const SECURITY_CHOICES: Array<[Security, string]> = [
  ['tls', 'accounts.security.tls'], ['starttls', 'accounts.security.starttls'], ['none', 'accounts.security.none'],
]
/** 自动发现来源 → 词典 key（取词在渲染处完成）。 */
export const SOURCE_LABEL_KEYS: Record<string, string> = {
  builtin: 'accounts.source.builtin', ispdb: 'accounts.source.ispdb',
  mx: 'accounts.source.mx', guess: 'accounts.source.guess',
}

export const blankServer = (fallbackPort: number): ServerForm => ({ host: '', port: String(fallbackPort), security: 'tls', username: '' })

export function fromServerInput(server: ServerWire, fallbackPort: number, fallbackUser: string): ServerForm {
  const security: Security =
    server.security === 'starttls' || server.security === 'none' ? server.security : 'tls'
  return {
    host: server.host, security, username: server.username || fallbackUser,
    port: String(server.port && server.port > 0 ? server.port : fallbackPort),
  }
}

export function toServerInput(server: ServerForm, fallbackPort: number): ServerWire {
  const port = Number(server.port) || fallbackPort
  return { host: server.host.trim(), port, security: server.security, username: server.username.trim() || undefined }
}

/** 向导错误提示：按错误码取词典文案，未知错误回退后端消息。 */
export function describeError(error: unknown): string {
  if (error instanceof UnifoldApiError) {
    if (error.code === 'INVALID_EMAIL') return t('accounts.error.invalidEmail')
    if (error.code === 'DISCOVERY_FAILED') return t('accounts.error.discoveryFailed')
    if (error.status === 401) return t('accounts.error.sessionExpired')
    if (error.status === 429) return t('accounts.error.rateLimited')
    return error.message
  }
  return t('accounts.error.network')
}
