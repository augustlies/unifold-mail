import type { ThreadDetail, UnifoldClient } from '@unifold/shared'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { t } from '../appI18n'
import { useMarkThreadRead } from '../hooks/useMarkThreadRead'
import { cn } from '../lib/utils'
import { ReplyActions } from './ReplyActions'
import { ThreadEntry } from './ThreadEntry'
import { TranslateButton, TranslateErrorAlert, useMessageTranslation } from './TranslatePanel'
import { Alert, AlertDescription } from './ui/alert'
import { Button } from './ui/button'
import { Skeleton } from './ui/skeleton'

// 三个格式化函数随条目组件迁到 ThreadEntry.tsx，这里保留同名导出以免调用方改动。
export { formatMoment, formatRecipients, formatSize } from './ThreadEntry'

export interface ThreadReaderProps {
  client: UnifoldClient
  threadId: string
}

const SLOW_LOAD_MS = 15_000

/** 加载对话时的占位：标题与两行发件人头的 Skeleton。 */
function ThreadSkeleton() {
  return (
    <div role="status" aria-label={t('mail.reader.loading')} className="space-y-4 py-2">
      <span className="sr-only">{t('mail.reader.loading')}</span>
      {[0, 1].map((key) => (
        <div key={key} className="flex items-center gap-3">
          <Skeleton className="h-9 w-9 rounded-full" />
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
 * 对话串阅读器（M8-P09）：历史邮件折叠为一行，最新一封默认展开。
 * 阅读面是 `--porcelain-reading` 纯实底（零纹理零玻璃），正文列 70ch（14px 正文 ≈ 65~75 字符），
 * 标题走衬线，换信时 150ms 淡入；HTML 正文仍只经 EmailSandboxFrame 渲染。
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
    <aside aria-label={t('mail.reader.regionLabel')} className="flex min-h-0 flex-1 flex-col px-4 pb-6 pt-4 lg:h-full lg:px-0 lg:pb-0 lg:pt-0">
      <header className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-border/70 pb-3 lg:mb-0 lg:h-[54px] lg:shrink-0 lg:flex-nowrap lg:px-7 lg:pb-0">
        <div className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground lg:text-[12.5px]">
          <span className="shrink-0 tabular-nums">{t('mail.reader.messageCount', { count: messages.length })}</span>
          {latestDetail && (latestDetail.message.from_name || latestDetail.message.from_address) ? (
            <>
              <span aria-hidden="true" className="hidden lg:inline">·</span>
              <span className="hidden truncate font-semibold text-foreground lg:inline">
                {latestDetail.message.from_name || latestDetail.message.from_address}
              </span>
            </>
          ) : null}
        </div>
        <div data-testid="reader-actions" className="flex flex-nowrap items-center gap-1.5">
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
        </div>
      </header>

      {/* 阅读区左右内距只走这里的 `lg:px-10`（40px），必须与主题无关：
          旧桌面样式表把内距写在 `:root:not(.dark)` 作用域里，墨釉下没有兜底 padding，
          正文就贴到阅读板左边缘（M8-P20 回归）。该表已在 M8-P18 删除，守卫见 MailPaneLayout.test.tsx。 */}
      <div className="flex min-h-0 flex-1 flex-col pb-10 lg:overflow-y-auto lg:px-10 lg:pb-10 lg:pt-7">
        <div key={threadId} className={cn(
          'flex min-h-0 flex-1 animate-in flex-col fade-in-0 duration-150 ease-out motion-reduce:animate-none',
          showTranslated ? 'mx-auto w-full max-w-[1320px]' : 'mx-auto w-full max-w-[70ch] text-[14px]',
        )}>
          <h2 className="mb-3 w-full break-words font-serif text-[19px] font-bold leading-[1.35] tracking-[.01em] text-foreground [overflow-wrap:anywhere] lg:mb-4 lg:text-[21px]">
            {messages[0]?.message.subject || t('mail.thread.noSubject')}
          </h2>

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

          <ol className="flex min-h-0 flex-1 flex-col">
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
      </div>
    </aside>
  )
}
