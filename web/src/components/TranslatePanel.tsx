import {
  UnifoldApiError,
  type TranslateMessagePayload,
  type TranslateTargetLocale,
  type UnifoldClient,
} from '@unifold/shared'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Languages, Loader2 } from 'lucide-react'
import { useState } from 'react'
import { pushViewUrl } from '../App'
import { t, useLocale } from '../appI18n'
import { openSecurityTab } from './SecuritySettingsTabs'
import { Alert, AlertDescription } from './ui/alert'
import { Button } from './ui/button'
import { Card, CardContent, CardHeader, CardTitle } from './ui/card'

export interface TranslatePanelProps {
  client: UnifoldClient
  messageId: string
}

/** 读信一键翻译面板：译文单独显示在原文下方，不覆盖原文，同一封信同一语言复用缓存。 */
export function TranslatePanel({ client, messageId }: TranslatePanelProps) {
  const locale = useLocale()
  const targetLocale: TranslateTargetLocale = locale.startsWith('zh') ? 'zh-CN' : 'en-US'
  const queryClient = useQueryClient()
  const cacheKey = ['translate', messageId, targetLocale] as const
  const [open, setOpen] = useState(false)

  const cached = queryClient.getQueryData<TranslateMessagePayload>(cacheKey)

  const mutation = useMutation({
    mutationFn: () => client.translateMessage(messageId, targetLocale),
    onSuccess: (data) => {
      queryClient.setQueryData(cacheKey, data)
      setOpen(true)
    },
  })

  const translated = cached ?? mutation.data

  const handleTranslateClick = () => {
    const hit = queryClient.getQueryData<TranslateMessagePayload>(cacheKey)
    if (hit) {
      setOpen(true)
      return
    }
    mutation.mutate()
  }

  const langLabel = targetLocale === 'zh-CN' ? t('mail.translate.langZh') : t('mail.translate.langEn')

  return (
    <div className="mt-3 space-y-2">
      {!open || !translated ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={mutation.isPending}
          onClick={handleTranslateClick}
        >
          {mutation.isPending ? (
            <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
          ) : (
            <Languages className="mr-1.5 h-3.5 w-3.5" />
          )}
          {mutation.isPending ? t('mail.translate.loading') : t('mail.translate.action')}
        </Button>
      ) : null}

      {mutation.isError && !open ? <TranslateErrorAlert error={mutation.error} onRetry={() => mutation.mutate()} /> : null}

      {open && translated ? (
        <Card className="border-border bg-muted/30">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 px-4 py-2.5">
            <CardTitle className="text-xs font-medium text-muted-foreground">
              {t('mail.translate.title', { lang: langLabel })}
            </CardTitle>
            <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(false)}>
              {t('mail.translate.hide')}
            </Button>
          </CardHeader>
          <CardContent className="space-y-2 px-4 pb-3 pt-0">
            {translated.subject ? (
              <p className="text-sm font-medium text-foreground">{translated.subject}</p>
            ) : null}
            <div className="whitespace-pre-wrap text-sm leading-relaxed text-foreground">
              {translated.text}
            </div>
            <p className="text-xs text-muted-foreground">{t('mail.translate.showOriginalNote')}</p>
          </CardContent>
        </Card>
      ) : null}
    </div>
  )
}

function TranslateErrorAlert({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const status = error instanceof UnifoldApiError ? error.status : undefined

  if (status === 409) {
    return (
      <Alert variant="destructive">
        <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
          <span>{t('mail.translate.notConfigured')}</span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              openSecurityTab('ai')
              pushViewUrl('security', { tab: 'ai' })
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
      <Alert variant="destructive">
        <AlertDescription>{t('mail.translate.limit')}</AlertDescription>
      </Alert>
    )
  }

  const reason = error instanceof Error ? error.message : String(error)
  return (
    <Alert variant="destructive">
      <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
        <span>{t('mail.translate.failed', { reason })}</span>
        <Button type="button" variant="outline" size="sm" onClick={onRetry}>
          {t('mail.translate.retry')}
        </Button>
      </AlertDescription>
    </Alert>
  )
}
