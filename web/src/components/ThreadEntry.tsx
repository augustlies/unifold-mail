import type { AttachmentMeta, MessageDetail, TranslateMessagePayload, UnifoldClient } from '@unifold/shared'
import { Paperclip } from 'lucide-react'
import { Fragment, useCallback } from 'react'
import { t } from '../appI18n'
import { joinDisplayList } from '../lib/listText'
import { EmailSandboxFrame } from './EmailSandboxFrame'
import { toEpochMs } from './MessageRow'
import { ReplyActions } from './ReplyActions'
import { TranslatedView } from './TranslatedView'
import { VerificationCodeBlock } from './VerificationCodeBlock'
import { Avatar, AvatarFallback } from './ui/avatar'
import { Button } from './ui/button'

/** 附件大小：B / KB / MB，保留一位小数。 */
export function formatSize(bytes: number): string {
  if (!bytes || bytes < 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

/** 邮件时间：YYYY-MM-DD HH:mm（本地时区）。 */
export function formatMoment(epochMsOrSeconds: number): string {
  if (!epochMsOrSeconds) return ''
  const date = new Date(toEpochMs(epochMsOrSeconds))
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

type RecipientLike = { name?: string; address?: string }

function recipientLabel(entry: RecipientLike | string): string {
  if (typeof entry === 'string') return entry.trim()
  const address = (entry.address ?? '').trim()
  const name = (entry.name ?? '').trim()
  return name && address ? `${name} <${address}>` : name || address
}

/** 收件人/抄送人 JSON 数组格式化为 `姓名 <地址>`，以「、」连接；无效输入返回占位符。 */
export function formatRecipients(rawJson: string): string {
  const empty = t('mail.reader.emptyValue')
  let parsed: unknown
  try {
    parsed = JSON.parse(rawJson)
  } catch {
    return empty
  }
  if (!rawJson || !Array.isArray(parsed)) return empty
  const labels = parsed
    .map((entry) => (typeof entry === 'string' || (entry && typeof entry === 'object')
      ? recipientLabel(entry as RecipientLike | string) : ''))
    .filter((label) => label.length > 0)
  return labels.length > 0 ? joinDisplayList(labels) : empty
}

function senderLabel(message: MessageDetail['message']): string {
  return message.from_name || message.from_address || t('mail.reader.unknownSender')
}

/** 发件人头像首字母：取显示名或地址的第一个字符（大写），都没有时用「?」。 */
function senderInitial(message: MessageDetail['message']): string {
  const first = Array.from((message.from_name || message.from_address || '').trim())[0]
  return first ? first.toUpperCase() : '?'
}

const HTTP_URL_RE = /(https?:\/\/[^\s<>"'`]+)/gi

function renderPlainTextWithLinks(text: string) {
  if (!text) return null
  return (
    <pre className="whitespace-pre-wrap break-words font-sans text-sm leading-relaxed text-foreground">
      {text.split(HTTP_URL_RE).map((part, index) => index % 2 === 1 && /^https?:\/\//i.test(part) ? (
        <a key={`${index}-${part}`} href={part} target="_blank" rel="noopener noreferrer nofollow"
          className="text-accent underline underline-offset-2 hover:opacity-80">{part}</a>
      ) : <Fragment key={index}>{part}</Fragment>)}
    </pre>
  )
}

function AttachmentCards({ attachments, url }: { attachments: AttachmentMeta[]; url: (a: AttachmentMeta) => string }) {
  if (attachments.length === 0) return null
  return (
    <ul aria-label={t('mail.reader.attachmentList')} className="mt-4 flex flex-wrap gap-2">
      {attachments.map((attachment) => (
        <li key={attachment.id} className="min-w-0 max-w-xs">
          <Button asChild variant="outline" className="h-auto w-full justify-start gap-2 rounded-lg bg-card px-3 py-2 text-left font-normal hover:bg-porcelain-raised">
            <a href={url(attachment)} download={attachment.filename || undefined} data-testid="attachment-card">
              <Paperclip aria-hidden="true" strokeWidth={1.75} className="text-muted-foreground" />
              <span className="min-w-0">
                <span className="block truncate text-[13px] font-medium text-foreground">{attachment.filename || t('mail.reader.unnamedAttachment')}</span>
                <span className="block truncate text-[11.5px] text-faint">
                  <span className="tabular-nums">{formatSize(attachment.size_bytes)}</span>{' · '}
                  {attachment.content_type || 'application/octet-stream'}
                </span>
              </span>
            </a>
          </Button>
        </li>
      ))}
    </ul>
  )
}

export interface ThreadEntryProps {
  client: UnifoldClient
  detail: MessageDetail
  expanded: boolean
  onToggle: () => void
  translated?: TranslateMessagePayload
}

/** 单封会话条目（M8-P09 拆出）：展开后正文铺 `--porcelain-reading` 纯实底，附件为白瓷厚边芯片。 */
export function ThreadEntry({ client, detail, expanded, onToggle, translated }: ThreadEntryProps) {
  const message = detail.message
  const url = useCallback((a: AttachmentMeta) => client.attachmentDownloadUrl(a.id), [client])
  const inlineUrl = useCallback((a: AttachmentMeta) => client.attachmentDownloadUrl(a.id, { inline: true }), [client])
  const showAddress = Boolean(message.from_name && message.from_address)

  return (
    <li data-testid="thread-entry" className="border-b border-border/60 py-4 last:border-b-0">
      <button type="button" onClick={onToggle} aria-expanded={expanded}
        className="-mx-2 flex w-[calc(100%+1rem)] items-start gap-3 rounded-lg px-2 py-1.5 text-left transition-colors duration-150 ease-out hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-porcelain-reading motion-reduce:transition-none">
        <Avatar aria-hidden="true" className="h-9 w-9 shrink-0">
          <AvatarFallback className="bg-selected text-[13px] font-semibold text-foreground [box-shadow:inset_0_1px_0_0_var(--porcelain-highlight)]">
            {senderInitial(message)}
          </AvatarFallback>
        </Avatar>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13.5px] font-semibold leading-5 text-foreground">{senderLabel(message)}</span>
          {showAddress ? (
            <span className="block truncate font-mono text-[11.5px] leading-5 text-faint">{message.from_address}</span>
          ) : null}
        </span>
        <span className="shrink-0 pt-0.5 text-[11.5px] leading-5 tabular-nums text-faint">
          {formatMoment(message.received_at || message.sent_at)}
        </span>
      </button>

      {expanded ? (
        <div className="mt-3 bg-porcelain-reading">
          <p className="text-xs leading-5 text-muted-foreground">
            {t('mail.reader.to', { recipients: formatRecipients(message.to_json) })}
            {message.cc_json && message.cc_json !== '[]'
              ? ` · ${t('mail.reader.cc', { recipients: formatRecipients(message.cc_json) })}`
              : ''}
          </p>
          {/* 正文一律纯实底；iframe 底色强制中性白，避免墨釉下深字压深底看不清。 */}
          <div className="mt-3 [&_iframe]:bg-white">
            {detail.verification_code ? <div className="mb-4"><VerificationCodeBlock code={detail.verification_code} /></div> : null}
            {translated ? (
              <TranslatedView original={{ html: detail.body_html, plainText: detail.body_plain }} translated={translated}
                attachments={detail.attachments} attachmentUrl={inlineUrl} title={t('mail.reader.bodyTitleWithId', { id: message.id })} />
            ) : detail.body_html ? (
              <EmailSandboxFrame title={t('mail.reader.bodyTitleWithId', { id: message.id })}
                html={detail.body_html} plainText={detail.body_plain} attachments={detail.attachments} attachmentUrl={inlineUrl} />
            ) : renderPlainTextWithLinks(detail.body_plain)}
          </div>
          <AttachmentCards attachments={detail.attachments} url={url} />
          <ReplyActions detail={detail} className="mt-5" />
        </div>
      ) : (
        <p className="truncate pb-1 pl-12 text-[13px] text-muted-foreground">{message.snippet || t('mail.reader.noSnippet')}</p>
      )}
    </li>
  )
}
