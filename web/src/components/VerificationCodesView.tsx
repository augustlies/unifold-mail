import type { Account, UnifoldClient, VerificationCode } from '@unifold/shared'
import { useQuery } from '@tanstack/react-query'
import { KeyRound } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { t } from '../appI18n'
import { cn } from '../lib/utils'
import { PorcelainCopyButton } from './cult/PorcelainCopyButton'
import { relativeTime, toEpochMs } from './MessageList'
import { ProviderIcon } from './ProviderIcon'
import { Badge } from './ui/badge'
import { Button } from './ui/button'
import { Card, CardContent } from './ui/card'
import { Skeleton } from './ui/skeleton'

export interface VerificationCodesViewProps {
  client: UnifoldClient
  accounts?: Account[]
  onOpenThread: (threadId: string) => void
}

const TEN_MINUTES_MS = 10 * 60 * 1000
const REFRESH_MS = 30_000

function selectElementText(el: HTMLElement | null): void {
  if (!el || typeof window === 'undefined' || typeof window.getSelection !== 'function') return
  const selection = window.getSelection()
  if (!selection) return
  const range = document.createRange()
  range.selectNodeContents(el)
  selection.removeAllRanges()
  selection.addRange(range)
}

function CodeCard({
  item,
  recipientEmail,
  accountColor,
  highlight,
  now,
  onOpenThread,
}: {
  item: VerificationCode
  recipientEmail?: string
  accountColor?: string
  highlight: boolean
  now: number
  onOpenThread: (threadId: string) => void
}) {
  const [copyStatus, setCopyStatus] = useState<'idle' | 'copied' | 'failed'>('idle')
  const codeRef = useRef<HTMLSpanElement>(null)
  const timerRef = useRef<number | null>(null)

  useEffect(() => () => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current)
  }, [])

  /** 两条复制入口（大字号数字与白瓷复制按钮）共用同一份反馈与自动回落计时。 */
  function announceCopy(ok: boolean) {
    if (!ok) selectElementText(codeRef.current)
    setCopyStatus(ok ? 'copied' : 'failed')
    if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    timerRef.current = window.setTimeout(() => setCopyStatus('idle'), 2000)
  }

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(item.code)
      announceCopy(true)
    } catch {
      announceCopy(false)
    }
  }

  const sender = item.from_name || item.from_address || t('mail.list.unknownSender')
  const iconEmail = item.from_address || ''
  const copyAriaLabel = t('mail.codes.copyCode', { code: item.code })

  return (
    // 厚边白瓷卡；10 分钟内的新验证码抬升为凸起瓷面并加青花细边。
    <Card raised={highlight} className={cn('w-full', highlight && 'ring-1 ring-accent/35')}>
      <CardContent className="flex flex-col gap-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <button
              type="button"
              aria-label={copyAriaLabel}
              onClick={() => void handleCopy()}
              className="rounded-md px-1.5 py-0.5 text-left transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span
                ref={codeRef}
                className="select-all font-mono text-3xl font-bold tracking-widest tabular-nums text-foreground"
              >
                {item.code}
              </span>
            </button>
            <PorcelainCopyButton
              value={item.code}
              label={copyAriaLabel}
              aria-label={copyAriaLabel}
              iconOnly
              size="icon"
              className="h-8 w-8 shrink-0"
              onCopied={announceCopy}
            />
            {copyStatus === 'copied' ? (
              <span role="status" className="text-xs font-medium text-foreground">
                {t('mail.codes.copied')}
              </span>
            ) : null}
            {copyStatus === 'failed' ? (
              <span role="status" className="text-xs font-medium text-destructive">
                {t('mail.codes.copyFailed')}
              </span>
            ) : null}
            {item.source === 'ai' ? (
              <Badge variant="secondary" className="shrink-0">
                {t('mail.codes.viaAi')}
              </Badge>
            ) : null}
          </div>
          <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
            {relativeTime(item.received_at, now)}
          </span>
        </div>

        <button
          type="button"
          aria-label={t('mail.codes.openSource')}
          onClick={() => onOpenThread(item.thread_id)}
          className="group flex w-full flex-col gap-1.5 rounded-md text-left hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
            <ProviderIcon email={iconEmail} size={24} />
            <span className="truncate font-medium text-foreground">
              {t('mail.codes.from', { name: sender })}
            </span>
            {item.from_address ? (
              <span className="truncate font-mono text-muted-foreground">· {item.from_address}</span>
            ) : null}
            {recipientEmail ? (
              <span className="flex min-w-0 items-center gap-1 truncate font-mono text-muted-foreground">
                {accountColor ? (
                  <span
                    aria-hidden="true"
                    className="h-1.5 w-1.5 shrink-0 rounded-full"
                    style={{ backgroundColor: accountColor }}
                  />
                ) : null}
                → {recipientEmail}
              </span>
            ) : null}
          </div>
          <p className="min-w-0 truncate text-sm text-foreground">
            {item.subject || t('mail.list.noSubject')}
          </p>
        </button>
      </CardContent>
    </Card>
  )
}

function CodesSkeleton() {
  return (
    <div role="status" aria-label={t('mail.list.loading')} className="space-y-3">
      {[0, 1, 2].map((key) => (
        <Card key={key} className="w-full">
          <CardContent className="space-y-3 p-4">
            <div className="flex items-center justify-between">
              <Skeleton className="h-9 w-36" />
              <Skeleton className="h-8 w-20" />
            </div>
            <Skeleton className="h-4 w-2/3" />
            <Skeleton className="h-4 w-1/2" />
          </CardContent>
        </Card>
      ))}
    </div>
  )
}

/** 验证码视图：展示近 24 小时所有邮箱的验证码，支持一键复制与跳转原信。 */
export function VerificationCodesView({ client, accounts = [], onOpenThread }: VerificationCodesViewProps) {
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), REFRESH_MS)
    return () => window.clearInterval(id)
  }, [])

  const query = useQuery({
    queryKey: ['messages', 'verification-codes'],
    queryFn: () => client.listVerificationCodes({ withinMinutes: 1440, limit: 30 }),
    refetchInterval: REFRESH_MS,
  })

  const items = query.data?.codes ?? []

  return (
    <section aria-label={t('mail.codes.title')} className="flex min-h-0 flex-1 flex-col overflow-y-auto bg-background p-4 sm:p-6">
      <header className="mb-4 space-y-1">
        <h1 className="font-serif text-xl font-bold leading-7 tracking-[.01em] text-foreground">
          {t('mail.codes.title')}
        </h1>
        <p className="text-sm text-muted-foreground">{t('mail.codes.intro')}</p>
      </header>

      {query.isLoading ? <CodesSkeleton /> : null}

      {query.isError ? (
        <div role="alert" className="flex flex-col items-start gap-3 rounded-card bg-card p-4 shadow-porcelain">
          <p className="text-sm text-destructive">{t('mail.codes.loadFailed')}</p>
          <Button type="button" variant="outline" size="sm" onClick={() => void query.refetch()}>
            {t('mail.codes.retry')}
          </Button>
        </div>
      ) : null}

      {!query.isLoading && !query.isError && items.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-2 py-12 text-center">
          <KeyRound aria-hidden="true" className="h-6 w-6 text-muted-foreground" strokeWidth={1.75} />
          <p className="text-sm text-muted-foreground">{t('mail.codes.empty')}</p>
        </div>
      ) : null}

      {!query.isLoading && !query.isError && items.length > 0 ? (
        <div className="space-y-3">
          {items.map((item, index) => {
            const account = accounts.find((a) => a.id === item.account_id)
            return (
              <CodeCard
                key={item.message_id}
                item={item}
                recipientEmail={account?.email_address}
                accountColor={account?.color}
                highlight={index === 0 && now - toEpochMs(item.received_at) <= TEN_MINUTES_MS}
                now={now}
                onOpenThread={onOpenThread}
              />
            )
          })}
        </div>
      ) : null}
    </section>
  )
}
