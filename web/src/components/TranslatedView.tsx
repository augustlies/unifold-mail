import type { AttachmentMeta, TranslateMessagePayload } from '@unifold/shared'
import { useEffect, useState } from 'react'
import { t } from '../appI18n'
import { cn } from '../lib/utils'
import { EmailSandboxFrame } from './EmailSandboxFrame'

export interface TranslatedViewProps {
  original: {
    html?: string
    plainText?: string
  }
  translated: TranslateMessagePayload
  attachments: AttachmentMeta[]
  attachmentUrl: (attachment: AttachmentMeta) => string
  title: string
}

function useWideScreen(): boolean {
  const [isWide, setIsWide] = useState(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
    return window.matchMedia('(min-width: 1280px)').matches
  })

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const mql = window.matchMedia('(min-width: 1280px)')
    setIsWide(mql.matches)
    const onChange = (event: MediaQueryListEvent) => setIsWide(event.matches)
    if (typeof mql.addEventListener === 'function') {
      mql.addEventListener('change', onChange)
      return () => mql.removeEventListener('change', onChange)
    }
    return undefined
  }, [])

  return isWide
}

/**
 * 邮件翻译对照视图（M8-P09 白瓷化）：
 * - 宽屏（>=1280px）：左右两栏并排，中间一道暖瓷细分隔线，均经 EmailSandboxFrame（DOMPurify + 沙箱 iframe）渲染；
 * - 窄屏：内凹瓷槽分段器切换「原文」/「译文」，凸起白瓷片标当前态，默认显示译文，原位切换。
 */
export function TranslatedView({
  original,
  translated,
  attachments,
  attachmentUrl,
  title,
}: TranslatedViewProps) {
  const isWide = useWideScreen()
  const [activeTab, setActiveTab] = useState<'translated' | 'original'>('translated')

  const translatedHtml = translated.html || undefined
  const translatedPlain = translated.html ? undefined : translated.text

  if (isWide) {
    return (
      <div className="grid grid-cols-2 divide-x divide-border/70 bg-porcelain-reading">
        <section className="min-w-0 space-y-2 pr-4">
          <h3 className="text-[11.5px] font-medium text-muted-foreground">{t('mail.translate.original')}</h3>
          <EmailSandboxFrame
            title={title}
            html={original.html ?? ''}
            plainText={original.plainText}
            attachments={attachments}
            attachmentUrl={attachmentUrl}
          />
        </section>
        <section className="min-w-0 space-y-2 pl-4">
          <div className="flex flex-wrap items-baseline gap-2">
            <h3 className="text-[11.5px] font-medium text-muted-foreground">{t('mail.translate.translated')}</h3>
            {translated.subject ? (
              <p className="truncate text-xs font-medium text-foreground">{translated.subject}</p>
            ) : null}
          </div>
          <EmailSandboxFrame
            title={`${title} - ${t('mail.translate.translated')}`}
            html={translatedHtml ?? ''}
            plainText={translatedPlain}
            attachments={attachments}
            attachmentUrl={attachmentUrl}
          />
        </section>
      </div>
    )
  }

  return (
    <div className="space-y-2 bg-porcelain-reading">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          role="tablist"
          aria-label={t('mail.translate.viewSwitch')}
          className="inline-flex items-center gap-0.5 rounded-lg bg-muted p-1 [box-shadow:inset_0_1px_2px_0_rgb(var(--porcelain-shadow-rgb)/0.08)]"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'original'}
            onClick={() => setActiveTab('original')}
            className={cn(
              'min-h-8 rounded-md px-3 py-1 text-xs font-medium transition-colors duration-150 ease-out motion-reduce:transition-none',
              activeTab === 'original'
                ? 'bg-porcelain-raised text-foreground shadow-porcelain-btn'
                : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {t('mail.translate.original')}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'translated'}
            onClick={() => setActiveTab('translated')}
            className={cn(
              'min-h-8 rounded-md px-3 py-1 text-xs font-medium transition-colors duration-150 ease-out motion-reduce:transition-none',
              activeTab === 'translated'
                ? 'bg-porcelain-raised text-foreground shadow-porcelain-btn'
                : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {t('mail.translate.translated')}
          </button>
        </div>
        {activeTab === 'translated' && translated.subject ? (
          <p className="min-w-0 truncate text-xs font-medium text-foreground">{translated.subject}</p>
        ) : null}
      </div>

      {activeTab === 'translated' ? (
        <EmailSandboxFrame
          title={`${title} - ${t('mail.translate.translated')}`}
          html={translatedHtml ?? ''}
          plainText={translatedPlain}
          attachments={attachments}
          attachmentUrl={attachmentUrl}
        />
      ) : (
        <EmailSandboxFrame
          title={title}
          html={original.html ?? ''}
          plainText={original.plainText}
          attachments={attachments}
          attachmentUrl={attachmentUrl}
        />
      )}
    </div>
  )
}
