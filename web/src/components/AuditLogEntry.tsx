import type { AuditLogEntry as AuditLogEntryData } from '@unifold/shared'
import { useState } from 'react'
import { t } from '../appI18n'
import { Badge, type BadgeProps } from './ui/badge'
import { Button } from './ui/button'
import { Card, CardContent } from './ui/card'

/** 展开后的 detail_json 最多显示的字符数，超出部分截断并提示。 */
export const AUDIT_DETAIL_MAX_CHARS = 1200

const ACTION_LABEL_KEYS: Record<string, string> = {
  'auth.login': 'audit.action.authLogin',
  'auth.login.totp': 'audit.action.authLoginTotp',
  'auth.login.failed': 'audit.action.authLoginFailed',
  'auth.logout': 'audit.action.authLogout',
  'auth.totp.enabled': 'audit.action.authTotpEnabled',
  'auth.totp.disabled': 'audit.action.authTotpDisabled',
  'auth.totp.failed': 'audit.action.authTotpFailed',
  'agent_token.created': 'audit.action.agentTokenCreated',
  'agent_token.updated': 'audit.action.agentTokenUpdated',
  'agent_token.revoked': 'audit.action.agentTokenRevoked',
  'approval.approve': 'audit.action.approvalApprove',
  'approval.reject': 'audit.action.approvalReject',
  'approval.approve_failed': 'audit.action.approvalApproveFailed',
  'account.created': 'audit.action.accountCreated',
  'account.updated': 'audit.action.accountUpdated',
  'account.deleted': 'audit.action.accountDeleted',
  'account.sync_requested': 'audit.action.accountSyncRequested',
  list_accounts: 'audit.action.listAccounts',
  search_emails: 'audit.action.searchEmails',
  read_email_thread: 'audit.action.readEmailThread',
  organize_emails: 'audit.action.organizeEmails',
  send_email: 'audit.action.sendEmail',
  create_draft: 'audit.action.createDraft',
  list_pending_approvals: 'audit.action.listPendingApprovals',
  'tools/list': 'audit.action.toolsList',
  'tools/call': 'audit.action.toolsCall',
}

/** 执行者徽章：人类=暖釉、AI 令牌=青花浅釉、系统=龙泉浅釉，三种一眼可分。 */
const ACTOR_BADGES: Record<string, { variant: BadgeProps['variant']; className?: string }> = {
  user: { variant: 'secondary' },
  agent_token: { variant: 'outline', className: 'border-accent/40 bg-accent-soft text-accent' },
  system: { variant: 'success' },
}

function actorBadgeText(entry: AuditLogEntryData): string {
  const name = entry.actor_name?.trim()
  if (entry.actor_type === 'user') return name ? `${t('audit.actorHuman')} · ${name}` : t('audit.actorHuman')
  if (entry.actor_type === 'agent_token') return name ? `${t('audit.actorAgent')} · ${name}` : t('audit.actorAgent')
  if (entry.actor_type === 'system') return t('audit.actorSystem')
  return entry.actor_type
}

function parseDetail(raw: string): { formatted: string; denied: boolean } {
  if (!raw) return { formatted: '{}', denied: false }
  try {
    const parsed: unknown = JSON.parse(raw)
    const denied = typeof parsed === 'object' && parsed !== null && (parsed as Record<string, unknown>).denied === true
    return { formatted: JSON.stringify(parsed, null, 2), denied }
  } catch {
    return { formatted: raw, denied: false }
  }
}

function shortId(id: string): string {
  return id.length > 16 ? `${id.slice(0, 12)}…` : id
}

function formatTime(ms: number): string {
  return new Date(ms).toLocaleString('zh-CN', { hour12: false })
}

export function AuditLogEntry({ entry }: { entry: AuditLogEntryData }) {
  const [open, setOpen] = useState(false)
  const { formatted, denied } = parseDetail(entry.detail_json)
  const shown = formatted.length > AUDIT_DETAIL_MAX_CHARS ? `${formatted.slice(0, AUDIT_DETAIL_MAX_CHARS)}…` : formatted
  const actionKey = ACTION_LABEL_KEYS[entry.action]
  const label = actionKey ? t(actionKey) : entry.action
  const actorBadge = ACTOR_BADGES[entry.actor_type] ?? { variant: 'secondary' as const }

  return (
    <Card data-testid="audit-row">
      <CardContent className="space-y-2.5 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Badge
            data-testid="audit-actor"
            variant={actorBadge.variant}
            className={actorBadge.className}
          >
            {actorBadgeText(entry)}
          </Badge>
          <time className="whitespace-nowrap text-xs tabular-nums text-muted-foreground">
            {formatTime(entry.created_at)}
          </time>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium text-foreground">{label}</span>
          {actionKey ? <span className="font-mono text-xs text-faint">{entry.action}</span> : null}
          {denied ? (
            <Badge data-testid="audit-denied" variant="destructive">
              {t('audit.denied')}
            </Badge>
          ) : null}
        </div>

        <div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-expanded={open}
            className="h-auto px-0 py-1 text-xs font-medium text-accent hover:bg-transparent hover:underline"
            onClick={() => setOpen((value) => !value)}
          >
            {open ? t('audit.hideDetails') : t('audit.details')}
          </Button>

          {open ? (
            <div className="mt-2 space-y-2.5 border-t border-border/70 pt-2.5 text-xs text-muted-foreground">
              <dl className="grid gap-1.5 sm:grid-cols-3">
                <div>
                  <dt className="font-medium text-foreground">{t('audit.actorId')}</dt>
                  <dd className="font-mono break-all">{entry.actor_id || '—'}</dd>
                </div>
                <div>
                  <dt className="font-medium text-foreground">{t('audit.row.target')}</dt>
                  <dd className="break-all">
                    {entry.target_type || '—'}
                    {entry.target_id ? ` · ${shortId(entry.target_id)}` : ''}
                  </dd>
                </div>
                <div>
                  <dt className="font-medium text-foreground">{t('audit.row.ip')}</dt>
                  <dd className="font-mono">{entry.ip_address || '—'}</dd>
                </div>
              </dl>
              {/* 脱敏 JSON：内凹暖釉实底 + 等宽字体，像一张压进瓷面的小铭牌。 */}
              <pre
                data-testid="audit-detail"
                className="max-h-64 overflow-auto whitespace-pre-wrap break-all rounded-md border border-porcelain-rim/70 bg-muted/70 px-3 py-2 font-mono text-xs leading-relaxed text-muted-foreground [box-shadow:inset_0_1px_2px_0_rgb(var(--porcelain-shadow-rgb)/0.08)]"
              >
                {shown}
              </pre>
            </div>
          ) : null}
        </div>
      </CardContent>
    </Card>
  )
}
