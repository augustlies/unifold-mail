import { UnifoldApiError } from '@unifold/shared'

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
export const SECURITY_CHOICES: Array<[Security, string]> = [['tls', 'SSL/TLS（推荐）'], ['starttls', 'STARTTLS'], ['none', '不加密']]
export const SOURCE_LABELS: Record<string, string> = { builtin: '内置服务商库', ispdb: 'Thunderbird 配置库', mx: 'DNS MX 推断' }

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

export function describeError(error: unknown): string {
  if (error instanceof UnifoldApiError) {
    if (error.code === 'INVALID_EMAIL') return '邮箱地址格式不正确，请检查后重试。'
    if (error.code === 'DISCOVERY_FAILED') return '自动发现失败，请展开「高级设置」手动填写收发信服务器。'
    if (error.status === 401) return '登录状态已过期，请重新登录。'
    if (error.status === 429) return '尝试次数过多，请稍后再试。'
    return error.message
  }
  return '网络异常，请确认服务已启动。'
}
