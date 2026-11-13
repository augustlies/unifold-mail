import type { Account, AttachmentMeta, MessageDetail } from '@unifold/shared'
import { sanitizeEmailHtml } from '../components/EmailSandboxFrame'
import { formatRecipients } from '../components/ThreadReader'

export type ComposeMode = 'new' | 'reply' | 'reply_all' | 'forward'

export interface FromIdentityResult {
  accountId: string
  account: Account | null
  fallbackReason: string | null
  disabledReason: string | null
}

export interface ComposeInitialState {
  mode: ComposeMode
  fromAccountId: string
  fromFallbackReason: string | null
  fromDisabledReason: string | null
  to: string[]
  cc: string[]
  bcc: string[]
  subject: string
  bodyHtml: string
  bodyText: string
  inReplyToMessageId: string | null
  forwardOfMessageId: string | null
  forwardAttachments: AttachmentMeta[]
}

const NO_SENDABLE_REASON = '当前没有可用于发信的邮箱账号（所有账号均为仅收信或未配置）。'
const FALLBACK_RECEIVE_ONLY = '原收信邮箱为仅收信模式，已自动切换为默认发信邮箱。'
const FALLBACK_UNAVAILABLE = '原收信邮箱不可用于发信，已自动切换为默认发信邮箱。'

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function plainToHtml(plain: string): string {
  if (!plain) return ''
  return escapeHtml(plain).replace(/\r?\n/g, '<br>')
}

function htmlToPlainText(html: string): string {
  if (!html) return ''
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|blockquote|h[1-6]|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&amp;/gi, '&')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function formatSender(detail: MessageDetail): string {
  const { from_name, from_address } = detail.message
  if (from_name && from_address) return `${from_name} <${from_address}>`
  return from_address || from_name || ''
}

function formatMessageTime(sentAt: number): string {
  if (!sentAt) return ''
  const ms = sentAt < 1e12 ? sentAt * 1000 : sentAt
  return new Date(ms).toLocaleString('zh-CN', { hour12: false })
}

function prefixSubject(subject: string, kind: 'reply' | 'forward'): string {
  const trimmed = (subject ?? '').trim()
  if (kind === 'reply') {
    if (/^(re|回复)\s*[:：]/i.test(trimmed)) return trimmed
    return trimmed ? `Re: ${trimmed}` : 'Re:'
  }
  if (/^(fwd?|转发)\s*[:：]/i.test(trimmed)) return trimmed
  return trimmed ? `Fwd: ${trimmed}` : 'Fwd:'
}

function parseRecipientAddresses(rawJson: string): string[] {
  if (!rawJson) return []
  try {
    const parsed = JSON.parse(rawJson) as unknown
    if (!Array.isArray(parsed)) return []
    const out: string[] = []
    for (const item of parsed) {
      if (typeof item === 'string' && item.trim()) {
        out.push(item.trim())
      } else if (item && typeof item === 'object' && typeof (item as { address?: unknown }).address === 'string') {
        const addr = ((item as { address: string }).address ?? '').trim()
        if (addr) out.push(addr)
      }
    }
    return out
  } catch {
    return []
  }
}

function dedupeEmails(emails: string[], excludeLower: Set<string>): string[] {
  const seen = new Set<string>(excludeLower)
  const result: string[] = []
  for (const raw of emails) {
    const addr = raw.trim()
    if (!addr) continue
    const lower = addr.toLowerCase()
    if (seen.has(lower)) continue
    seen.add(lower)
    result.push(addr)
  }
  return result
}

function extractBodyHtml(detail: MessageDetail): string {
  if (detail.body_html && detail.body_html.trim()) {
    return sanitizeEmailHtml(detail.body_html, {
      attachments: detail.attachments,
    }).html
  }
  return plainToHtml(detail.body_plain ?? '')
}

function extractBodyPlain(detail: MessageDetail): string {
  if (detail.body_plain && detail.body_plain.trim()) {
    return detail.body_plain.trim()
  }
  if (detail.body_html && detail.body_html.trim()) {
    return htmlToPlainText(sanitizeEmailHtml(detail.body_html).html)
  }
  return ''
}

function quoteLines(text: string): string {
  if (!text) return '>'
  return text
    .split(/\r?\n/)
    .map((line) => (line ? `> ${line}` : '>'))
    .join('\n')
}

function isCidReferenced(contentId: string, bodyHtml: string): boolean {
  if (!contentId || !bodyHtml) return false
  const cleanId = contentId.trim().replace(/^<|>$/g, '')
  if (!cleanId) return false
  const escaped = cleanId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`cid:${escaped}`, 'i').test(bodyHtml)
}

export function pickFromIdentity(
  mode: ComposeMode,
  detail: MessageDetail | null | undefined,
  accounts: Account[],
  currentAccountId?: string | null,
): FromIdentityResult {
  const sendable = accounts.filter((a) => !a.receive_only)
  const firstSendable = sendable[0]
  if (!firstSendable) {
    return {
      accountId: '',
      account: null,
      fallbackReason: null,
      disabledReason: NO_SENDABLE_REASON,
    }
  }

  if (mode === 'new' || !detail) {
    if (currentAccountId && currentAccountId !== 'all') {
      const matched = accounts.find((a) => a.id === currentAccountId)
      if (matched && !matched.receive_only) {
        return { accountId: matched.id, account: matched, fallbackReason: null, disabledReason: null }
      }
      if (matched && matched.receive_only) {
        return {
          accountId: firstSendable.id,
          account: firstSendable,
          fallbackReason: FALLBACK_RECEIVE_ONLY,
          disabledReason: null,
        }
      }
    }
    return { accountId: firstSendable.id, account: firstSendable, fallbackReason: null, disabledReason: null }
  }

  const recipientAddrs = [
    ...parseRecipientAddresses(detail.message.to_json),
    ...parseRecipientAddresses(detail.message.cc_json),
  ].map((a) => a.toLowerCase())

  let matched: Account | undefined
  for (const addr of recipientAddrs) {
    matched = accounts.find((a) => a.email_address.trim().toLowerCase() === addr)
    if (matched) break
  }
  if (!matched && detail.message.account_id) {
    matched = accounts.find((a) => a.id === detail.message.account_id)
  }

  if (matched && !matched.receive_only) {
    return { accountId: matched.id, account: matched, fallbackReason: null, disabledReason: null }
  }

  const fallbackReason = matched?.receive_only ? FALLBACK_RECEIVE_ONLY : FALLBACK_UNAVAILABLE
  return {
    accountId: firstSendable.id,
    account: firstSendable,
    fallbackReason,
    disabledReason: null,
  }
}

export function buildComposeInitialState(
  mode: ComposeMode,
  detail: MessageDetail | null | undefined,
  accounts: Account[],
  currentAccountId?: string | null,
): ComposeInitialState {
  const from = pickFromIdentity(mode, detail, accounts, currentAccountId)

  if (mode === 'new' || !detail) {
    return {
      mode: 'new',
      fromAccountId: from.accountId,
      fromFallbackReason: from.fallbackReason,
      fromDisabledReason: from.disabledReason,
      to: [],
      cc: [],
      bcc: [],
      subject: '',
      bodyHtml: '',
      bodyText: '',
      inReplyToMessageId: null,
      forwardOfMessageId: null,
      forwardAttachments: [],
    }
  }

  const sender = formatSender(detail)
  const timeStr = formatMessageTime(detail.message.sent_at)
  const origHtml = extractBodyHtml(detail)
  const origPlain = extractBodyPlain(detail)

  if (mode === 'reply' || mode === 'reply_all') {
    const ownSet = new Set(accounts.map((a) => a.email_address.trim().toLowerCase()).filter(Boolean))
    let to: string[] = []
    let cc: string[] = []

    if (mode === 'reply') {
      to = detail.message.from_address ? [detail.message.from_address.trim()] : []
    } else {
      const rawTo = [
        detail.message.from_address,
        ...parseRecipientAddresses(detail.message.to_json),
      ]
      to = dedupeEmails(rawTo, ownSet)
      const excludeForCc = new Set([...ownSet, ...to.map((a) => a.toLowerCase())])
      cc = dedupeEmails(parseRecipientAddresses(detail.message.cc_json), excludeForCc)
    }

    const headerText = `在 ${timeStr}，${sender} 写道：`
    return {
      mode,
      fromAccountId: from.accountId,
      fromFallbackReason: from.fallbackReason,
      fromDisabledReason: from.disabledReason,
      to,
      cc,
      bcc: [],
      subject: prefixSubject(detail.message.subject, 'reply'),
      bodyHtml: `<p><br></p><p>${escapeHtml(headerText)}</p><blockquote>${origHtml}</blockquote>`,
      bodyText: `\n\n${headerText}\n${quoteLines(origPlain)}`,
      inReplyToMessageId: detail.message.id,
      forwardOfMessageId: null,
      forwardAttachments: [],
    }
  }

  const toList = formatRecipients(detail.message.to_json)

  const forwardHeaderLines = [
    '---------- 转发的邮件 ----------',
    `发件人：${sender}`,
    `时间：${timeStr}`,
    `主题：${detail.message.subject ?? ''}`,
    `收件人：${toList}`,
  ]

  const forwardAttachments = (detail.attachments ?? []).filter(
    (att) => !(att.content_id && isCidReferenced(att.content_id, detail.body_html ?? '')),
  )

  return {
    mode: 'forward',
    fromAccountId: from.accountId,
    fromFallbackReason: from.fallbackReason,
    fromDisabledReason: from.disabledReason,
    to: [],
    cc: [],
    bcc: [],
    subject: prefixSubject(detail.message.subject, 'forward'),
    bodyHtml: `<p><br></p><p>${forwardHeaderLines.map(escapeHtml).join('<br>')}</p>${origHtml}`,
    bodyText: `\n\n${forwardHeaderLines.join('\n')}\n\n${origPlain}`,
    inReplyToMessageId: null,
    forwardOfMessageId: detail.message.id,
    forwardAttachments,
  }
}
