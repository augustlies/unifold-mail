import type { AttachmentMeta, MessageDetail, ThreadDetail, TranslateMessagePayload, UnifoldClient } from '@unifold/shared'
import { useQuery } from '@tanstack/react-query'
import { useCompose } from '../hooks/useCompose'
import { useMarkThreadRead } from '../hooks/useMarkThreadRead'
import { Forward, Paperclip, Reply, ReplyAll } from 'lucide-react'
import { Fragment, useCallback, useEffect, useState } from 'react'
import { t } from '../appI18n'
import { cn } from '../lib/utils'
import { EmailSandboxFrame } from './EmailSandboxFrame'
import { TranslateButton, TranslateErrorAlert, useMessageTranslation } from './TranslatePanel'
import { TranslatedView } from './TranslatedView'
import { Alert, AlertDescription } from './ui/alert'
import { Avatar, AvatarFallback } from './ui/avatar'
import { Button } from './ui/button'
import { Skeleton } from './ui/skeleton'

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

/** 发件人头像首字母：取显示名或地址的第一个字符（大写），都没有时用「?」。 */
function senderInitial(message: MessageDetail['message']): string {
  const source = (message.from_name || message.from_address || '').trim()
  const first = Array.from(source)[0]
  return first ? first.toUpperCase() : '?'
}

const SLOW_LOAD_MS = 15_000
const HTTP_URL_RE = /(https?:\/\/[^\s<>"'`]+)/gi

function renderPlainTextWithLinks(text: string) {
  if (!text) return null
  return (
    <pre className="whitespace-pre-wrap break-words font-sans text-sm leading-relaxed text-foreground">
      {text.split(HTTP_URL_RE).map((part, index) => (
        index % 2 === 1 && /^https?:\/\//i.test(part) ? (
          <a key={`${index}-${part}`} href={part} target="_blank" rel="noopener noreferrer nofollow"
            className="text-primary underline underline-offset-2 hover:opacity-80">{part}</a>
        ) : <Fragment key={index}>{part}</Fragment>
      ))}
    </pre>
  )
}

function AttachmentCards({ attachments, url }: { attachments: AttachmentMeta[]; url: (attachment: AttachmentMeta) => string }) {
  if (attachments.length === 0) return null
  return (
    <ul aria-label={t('mail.reader.attachmentList')} className="mt-3 flex flex-wrap gap-2">
      {attachments.map((attachment) => (
        <li key={attachment.id} className="min-w-0 max-w-xs">
          <Button asChild variant="outline"
            className="h-auto w-full justify-start gap-2 bg-card px-3 py-2 text-left font-normal">
            <a href={url(attachment)} download={attachment.filename || undefined} data-testid="attachment-card">
              <Paperclip aria-hidden="true" strokeWidth={1.75} className="text-muted-foreground" />
              <span className="min-w-0">
                <span className="block truncate text-[13px] font-medium text-foreground">
                  {attachment.filename || t('mail.reader.unnamedAttachment')}
                </span>
                <span className="block truncate text-xs text-muted-foreground">
                  <span className="tabular-nums">{formatSize(attachment.size_bytes)}</span>
                  {' · '}{attachment.content_type || 'application/octet-stream'}
                </span>
              </span>
            </a>
          </Button>
        </li>
      ))}
    </ul>
  )
}

function ReplyActions({ detail, className }: { detail: MessageDetail; className?: string }) {
  const open = useCompose((s) => s.openCompose)
  return (
    <div className={cn('flex flex-wrap items-center gap-1.5', className)}>
      <Button type="button" variant="outline" size="sm" onClick={() => open('reply', detail)}>
        <Reply aria-hidden="true" className="mr-1 h-3.5 w-3.5" strokeWidth={1.75} />
        {t('compose.title.reply')}
      </Button>
      <Button type="button" variant="outline" size="sm" onClick={() => open('reply_all', detail)}>
        <ReplyAll aria-hidden="true" className="mr-1 h-3.5 w-3.5" strokeWidth={1.75} />
        {t('compose.title.reply_all')}
      </Button>
      <Button type="button" variant="outline" size="sm" onClick={() => open('forward', detail)}>
        <Forward aria-hidden="true" className="mr-1 h-3.5 w-3.5" strokeWidth={1.75} />
        {t('compose.title.forward')}
      </Button>
    </div>
  )
}

interface EntryProps {
  client: UnifoldClient
  detail: MessageDetail
  expanded: boolean
  onToggle: () => void
  translated?: TranslateMessagePayload
}

function ThreadEntry({ client, detail, expanded, onToggle, translated }: EntryProps) {
  const message = detail.message
  const attachmentUrl = useCallback(
    (attachment: AttachmentMeta) => client.attachmentDownloadUrl(attachment.id),
    [client],
  )
  const inlineUrl = useCallback(
    (attachment: AttachmentMeta) => client.attachmentDownloadUrl(attachment.id, { inline: true }),
    [client],
  )
  const showAddress = Boolean(message.from_name && message.from_address)

  return (
    <li data-testid="thread-entry" className="border-b border-border py-3 last:border-b-0">
      <button type="button" onClick={onToggle} aria-expanded={expanded}
        className="-mx-2 flex w-[calc(100%+1rem)] items-start gap-3 rounded-md px-2 py-1.5 text-left transition-colors duration-150 ease-out hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <Avatar aria-hidden="true" className="h-8 w-8">
          <AvatarFallback className="bg-selected text-[13px] font-bold text-foreground">
            {senderInitial(message)}
          </AvatarFallback>
        </Avatar>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-bold leading-5 text-foreground">{senderLabel(message)}</span>
          {showAddress ? (
            <span className="block truncate font-mono text-[13px] leading-5 text-muted-foreground">{message.from_address}</span>
          ) : null}
        </span>
        <span className="shrink-0 text-xs leading-5 tabular-nums text-muted-foreground">
          {formatMoment(message.received_at || message.sent_at)}
        </span>
      </button>

      {expanded ? (
        <div className="pt-3">
          <p className="text-xs leading-4 text-muted-foreground">
            {t('mail.reader.to', { recipients: formatRecipients(message.to_json) })}
            {message.cc_json && message.cc_json !== '[]'
              ? ` · ${t('mail.reader.cc', { recipients: formatRecipients(message.cc_json) })}`
              : ''}
          </p>
          <div className="mt-4">
            {translated ? (
              <TranslatedView
                original={{ html: detail.body_html, plainText: detail.body_plain }}
                translated={translated}
                attachments={detail.attachments}
                attachmentUrl={inlineUrl}
                title={t('mail.reader.bodyTitleWithId', { id: message.id })}
              />
            ) : detail.body_html ? (
              <EmailSandboxFrame title={t('mail.reader.bodyTitleWithId', { id: message.id })}
                html={detail.body_html} plainText={detail.body_plain} attachments={detail.attachments} attachmentUrl={inlineUrl} />
            ) : renderPlainTextWithLinks(detail.body_plain)}
          </div>
          <AttachmentCards attachments={detail.attachments} url={attachmentUrl} />
          <ReplyActions detail={detail} className="mt-4" />
        </div>
      ) : (
        <p className="truncate pb-1 pl-11 text-[13px] text-muted-foreground">{message.snippet || t('mail.reader.noSnippet')}</p>
      )}
    </li>
  )
}

/** 加载对话时的占位：标题与两行发件人头的 Skeleton。 */
function ThreadSkeleton() {
  return (
    <div role="status" aria-label={t('mail.reader.loading')} className="space-y-4 py-2">
      <span className="sr-only">{t('mail.reader.loading')}</span>
      {[0, 1].map((key) => (
        <div key={key} className="flex items-center gap-3">
          <Skeleton className="h-8 w-8 rounded-full" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-3.5 w-1/3" />
            <Skeleton className="h-3 w-2/3" />
          </div>
        </div>
      ))}
    </div>
  )
}

/**
 * 对话串阅读器：历史邮件折叠为一行，最新一封默认展开，底部附件卡片可流式下载。
 * 外观照 reading-desktop 设计稿：衬线 22px 标题、正文列最大宽 640px、内边距 28px 40px；
 * 阅读区左侧阴影由外层（InboxPage）提供，HTML 正文只经 EmailSandboxFrame 渲染。
 */
export function ThreadReader({ client, threadId }: ThreadReaderProps) {
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({})
  const [slowLoading, setSlowLoading] = useState(false)
  const [retryTick, setRetryTick] = useState(0)

  const query = useQuery({
    queryKey: ['thread', threadId, retryTick],
    queryFn: () => client.getThread(threadId),
    enabled: Boolean(threadId),
  })

  useEffect(() => {
    setSlowLoading(false)
    if (!query.isLoading) return
    const timer = setTimeout(() => setSlowLoading(true), SLOW_LOAD_MS)
    return () => clearTimeout(timer)
  }, [query.isLoading, threadId, retryTick])

  const thread: ThreadDetail | undefined = query.data
  useMarkThreadRead(client, thread)
  const messages = thread?.messages ?? []
  const latestDetail = messages.length > 0 ? messages[messages.length - 1] : undefined
  const latestId = latestDetail?.message.id
  const translation = useMessageTranslation(client, latestId)
  const showTranslated = Boolean(latestId && translation.open && translation.data)

  return (
    <aside aria-label={t('mail.reader.regionLabel')} className="flex min-h-0 flex-col px-10 pb-10 pt-7">
      <div className={cn('flex w-full max-w-[640px] min-h-0 flex-1 flex-col', showTranslated && 'xl:max-w-[1320px]')}>
        <header className="mb-4 flex items-baseline gap-3">
          <h2 className="min-w-0 flex-1 break-words font-serif text-[22px] font-bold leading-8 tracking-[.01em] text-foreground">
            {messages[0]?.message.subject || t('mail.thread.noSubject')}
          </h2>
          <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
            {t('mail.reader.messageCount', { count: messages.length })}
          </span>
          {latestDetail ? <ReplyActions detail={latestDetail} /> : null}
          {latestId ? (
            <TranslateButton
              isPending={translation.isPending}
              hasData={Boolean(translation.data)}
              open={translation.open}
              onClick={() => {
                if (translation.data && translation.open) {
                  translation.setOpen(false)
                } else {
                  translation.start()
                }
              }}
            />
          ) : null}
        </header>

        {translation.error && !translation.open ? (
          <div className="mb-4">
            <TranslateErrorAlert error={translation.error} onRetry={translation.start} />
          </div>
        ) : null}

        {query.isLoading ? (
          <>
            <ThreadSkeleton />
            {slowLoading ? (
              <Alert className="mb-4 flex items-center justify-between gap-3">
                <AlertDescription>{t('mail.thread.slow')}</AlertDescription>
                <Button type="button" variant="outline" size="sm" onClick={() => setRetryTick((n) => n + 1)}>{t('mail.thread.retry')}</Button>
              </Alert>
            ) : null}
          </>
        ) : null}
        {query.isError ? (
          <Alert variant="destructive" className="mb-4 flex items-center justify-between gap-3">
            <AlertDescription>{t('mail.thread.loadFailed')}</AlertDescription>
            <Button type="button" variant="outline" size="sm" onClick={() => void query.refetch()}>{t('mail.thread.retry')}</Button>
          </Alert>
        ) : null}

        <ol className={cn('flex min-h-0 flex-1 flex-col', messages.length > 0 && 'border-t border-border')}>
          {messages.map((detail) => {
            const id = detail.message.id
            const expanded = collapsed[id] ?? id === latestId
            return (
              <ThreadEntry key={id} client={client} detail={detail} expanded={expanded}
                translated={id === latestId && showTranslated ? translation.data : undefined}
                onToggle={() => setCollapsed((current) => ({ ...current, [id]: !expanded }))} />
            )
          })}
        </ol>
      </div>
    </aside>
  )
}
