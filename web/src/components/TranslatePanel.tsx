import {
  UnifoldApiError,
  type TranslateMessagePayload,
  type TranslateTargetLocale,
  type UnifoldClient,
} from '@unifold/shared'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Languages, Loader2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { pushViewUrl } from '../App'
import { t, useLocale } from '../appI18n'
import { openSecurityTab } from './SecuritySettingsTabs'
import { Alert, AlertDescription } from './ui/alert'
import { Button } from './ui/button'

export interface MessageTranslationState {
  data: TranslateMessagePayload | undefined
  isPending: boolean
  error: unknown
  open: boolean
  setOpen: (open: boolean) => void
  start: () => void
}

/** 读信翻译状态与请求 hook：同一封信同一语言复用 react-query 缓存，只请求一次。 */
export function useMessageTranslation(client: UnifoldClient, messageId: string | undefined): MessageTranslationState {
  const locale = useLocale()
  const targetLocale: TranslateTargetLocale = locale.startsWith('zh') ? 'zh-CN' : 'en-US'
  const queryClient = useQueryClient()
  const cacheKey = ['translate', messageId ?? '', targetLocale] as const
  const selectionKey = JSON.stringify(cacheKey)
  const [pane, setPane] = useState({ selectionKey, open: false })
  // Reset on selection changes; the open gate below keeps the first frame original.
  useEffect(() => {
    setPane({ selectionKey, open: false })
  }, [selectionKey])
  const setOpen = (open: boolean) => setPane({ selectionKey, open })

  const query = useQuery({
    queryKey: cacheKey,
    queryFn: () => {
      if (!messageId) return Promise.reject(new Error('missing messageId'))
      return client.translateMessage(messageId, targetLocale)
    },
    enabled: false,
    retry: false,
    staleTime: Infinity,
  })

  const start = () => {
    if (!messageId) return
    setOpen(true)
    if (!queryClient.getQueryData<TranslateMessagePayload>(cacheKey)) {
      void query.refetch()
    }
  }

  return {
    data: messageId ? query.data : undefined,
    isPending: Boolean(messageId && query.isFetching),
    error: messageId ? query.error : null,
    open: pane.selectionKey === selectionKey && pane.open && Boolean(query.data),
    setOpen,
    start,
  }
}

export interface TranslateButtonProps {
  isPending: boolean
  hasData: boolean
  open: boolean
  onClick: () => void
}

export function TranslateButton({ isPending, hasData, open, onClick }: TranslateButtonProps) {
  const label = isPending
    ? t('mail.translate.loading')
    : hasData && open
      ? t('mail.translate.showOriginal')
      : t('mail.translate.action')

  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      aria-label={label}
      title={label}
      className="h-10 w-10 border-input bg-card px-0 text-foreground shadow-porcelain-btn hover:bg-porcelain-raised sm:h-8 sm:w-auto sm:px-3"
      disabled={isPending}
      onClick={onClick}
    >
      {isPending ? (
        <Loader2 className="h-3.5 w-3.5 animate-spin sm:mr-1.5" />
      ) : (
        <Languages className="h-3.5 w-3.5 sm:mr-1.5" />
      )}
      <span className="hidden sm:inline">{label}</span>
    </Button>
  )
}

export function TranslateErrorAlert({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const status = error instanceof UnifoldApiError ? error.status : undefined

  if (status === 409) {
    return (
      <Alert variant="destructive" className="rounded-card">
        <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
          <span>{t('mail.translate.notConfigured')}</span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="border-input bg-card text-foreground shadow-porcelain-btn hover:bg-porcelain-raised"
            onClick={() => {
              openSecurityTab('translate')
              pushViewUrl('security', { tab: 'translate' })
            }}
          >
            {t('mail.translate.goSettings')}
          </Button>
        </AlertDescription>
      </Alert>
    )
  }

  if (status === 429) {
    return (
      <Alert variant="destructive" className="rounded-card">
        <AlertDescription>{t('mail.translate.limit')}</AlertDescription>
      </Alert>
    )
  }

  const reason = error instanceof Error ? error.message : String(error)
  return (
    <Alert variant="destructive" className="rounded-card">
      <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
        <span>{t('mail.translate.failed', { reason })}</span>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="border-input bg-card text-foreground shadow-porcelain-btn hover:bg-porcelain-raised"
          onClick={onRetry}
        >
          {t('mail.translate.retry')}
        </Button>
      </AlertDescription>
    </Alert>
  )
}
