import type { AttachmentMeta, MessageDetail, ThreadDetail, UnifoldClient } from '@unifold/shared'
import { useQuery } from '@tanstack/react-query'
import { useCallback, useState } from 'react'
import { t } from '../appI18n'
import { EmailSandboxFrame } from './EmailSandboxFrame'

export interface ThreadReaderProps {
  client: UnifoldClient
  threadId: string
}

/** 附件大小：B / KB / MB，保留一位小数。 */
export function formatSize(bytes: number): string {
  if (!bytes || bytes < 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

/** 后端时间戳可能是秒或毫秒（`UnixMilli`），统一归一化为毫秒。 */
export function toEpochMs(value: number): number {
  return value > 1e11 ? value : value * 1000
}

/** 邮件时间：YYYY-MM-DD HH:mm（本地时区）。 */
export function formatMoment(epochMsOrSeconds: number): string {
  if (!epochMsOrSeconds) return ''
  const date = new Date(toEpochMs(epochMsOrSeconds))
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

interface RecipientLike {
  name?: string
  address?: string
}

function recipientLabel(entry: RecipientLike | string): string {
  if (typeof entry === 'string') return entry.trim()
  const address = (entry.address ?? '').trim()
  const name = (entry.name ?? '').trim()
  if (name && address) return `${name} <${address}>`
  return name || address
}

/** 收件人/抄送人 JSON 数组格式化为 `姓名 <地址>`，以「、」连接；无效输入返回占位符。 */
export function formatRecipients(rawJson: string): string {
  const empty = t('mail.reader.emptyValue')
  if (!rawJson) return empty
  let parsed: unknown
  try {
    parsed = JSON.parse(rawJson)
  } catch {
    return empty
  }
  if (!Array.isArray(parsed)) return empty
  const labels = parsed
    .map((entry) => (typeof entry === 'string' || (entry && typeof entry === 'object')
      ? recipientLabel(entry as RecipientLike | string)
      : ''))
    .filter((label) => label.length > 0)
  return labels.length > 0 ? labels.join('、') : empty
}

function senderLabel(message: MessageDetail['message']): string {
  return message.from_name || message.from_address || t('mail.reader.unknownSender')
}

function AttachmentCards({ attachments, url }: { attachments: AttachmentMeta[]; url: (attachment: AttachmentMeta) => string }) {
  if (attachments.length === 0) return null
  return (
    <ul aria-label={t('mail.reader.attachmentList')} className="mt-3 flex flex-wrap gap-2">
      {attachments.map((attachment) => (
        <li key={attachment.id}>
          <a href={url(attachment)} download={attachment.filename || undefined}
            data-testid="attachment-card"
            className="flex max-w-xs items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700 transition hover:border-indigo-300 hover:bg-indigo-50">
            <span aria-hidden="true" className="text-base">📎</span>
            <span className="min-w-0">
              <span className="block truncate font-medium text-slate-800">{attachment.filename || t('mail.reader.unnamedAttachment')}</span>
              <span className="block text-[11px] text-slate-500">
                {formatSize(attachment.size_bytes)} · {attachment.content_type || 'application/octet-stream'}
              </span>
            </span>
          </a>
        </li>
      ))}
    </ul>
  )
}

interface EntryProps {
  client: UnifoldClient
  detail: MessageDetail
  expanded: boolean
  onToggle: () => void
}

function ThreadEntry({ client, detail, expanded, onToggle }: EntryProps) {
  const message = detail.message
  const attachmentUrl = useCallback(
    (attachment: AttachmentMeta) => client.attachmentDownloadUrl(attachment.id),
    [client],
  )
  const inlineUrl = useCallback(
    (attachment: AttachmentMeta) => client.attachmentDownloadUrl(attachment.id, { inline: true }),
    [client],
  )

  return (
    <li data-testid="thread-entry" className="rounded-xl border border-slate-200 bg-white shadow-sm">
      <button type="button" onClick={onToggle} aria-expanded={expanded}
        className="flex w-full items-baseline gap-2 px-3 py-2.5 text-left transition hover:bg-slate-50">
        <span className="truncate text-sm font-medium text-slate-800">{senderLabel(message)}</span>
        <span className="ml-auto shrink-0 text-xs text-slate-400">
          {formatMoment(message.received_at || message.sent_at)}
        </span>
      </button>

      {expanded ? (
        <div className="border-t border-slate-100 px-3 py-3">
          <p className="text-xs text-slate-500">
            {t('mail.reader.to', { recipients: formatRecipients(message.to_json) })}
            {message.cc_json && message.cc_json !== '[]'
              ? ` · ${t('mail.reader.cc', { recipients: formatRecipients(message.cc_json) })}`
              : ''}
          </p>
          <div className="mt-2">
            <EmailSandboxFrame
              title={t('mail.reader.bodyTitleWithId', { id: message.id })}
              html={detail.body_html}
              plainText={detail.body_plain}
              attachments={detail.attachments}
              attachmentUrl={inlineUrl}
            />
          </div>
          <AttachmentCards attachments={detail.attachments} url={attachmentUrl} />
        </div>
      ) : (
        <p className="truncate px-3 pb-2.5 text-xs text-slate-500">{message.snippet || t('mail.reader.noSnippet')}</p>
      )}
    </li>
  )
}

/** 对话串阅读器：历史邮件折叠为一行，最新一封默认展开，底部附件卡片可流式下载。 */
export function ThreadReader({ client, threadId }: ThreadReaderProps) {
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({})

  const query = useQuery({
    queryKey: ['thread', threadId],
    queryFn: () => client.getThread(threadId),
    enabled: Boolean(threadId),
  })

  const thread: ThreadDetail | undefined = query.data
  const messages = thread?.messages ?? []
  const latestId = messages.length > 0 ? messages[messages.length - 1]?.message.id : undefined

  return (
    <aside aria-label={t('mail.reader.regionLabel')} className="flex min-h-0 flex-col gap-2 rounded-xl border border-slate-200 bg-slate-50 p-2">
      <header className="flex items-baseline gap-2 px-1 py-1">
        <h2 className="truncate text-sm font-semibold text-slate-800">
          {messages[0]?.message.subject || t('mail.reader.noSubject')}
        </h2>
        <span className="ml-auto shrink-0 text-xs text-slate-500">
          {t('mail.reader.messageCount', { count: messages.length })}
        </span>
      </header>

      {query.isLoading ? <p className="px-2 py-6 text-sm text-slate-500">{t('mail.reader.loading')}</p> : null}
      {query.isError ? (
        <p role="alert" className="px-2 py-6 text-sm text-red-600">{t('mail.reader.loadFailed')}</p>
      ) : null}

      <ol className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto">
        {messages.map((detail) => {
          const id = detail.message.id
          const expanded = collapsed[id] ?? id === latestId
          return (
            <ThreadEntry key={id} client={client} detail={detail} expanded={expanded}
              onToggle={() => setCollapsed((current) => ({ ...current, [id]: !expanded }))} />
          )
        })}
      </ol>
    </aside>
  )
}
