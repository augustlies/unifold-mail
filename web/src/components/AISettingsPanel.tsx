import type { AISettings, UnifoldClient } from '@unifold/shared'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { t } from '../appI18n'
import { AIProfileList } from './AIProfileList'
import { AIReclassifyPanel } from './AIReclassifyPanel'
import { Alert, AlertDescription } from './ui/alert'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from './ui/alert-dialog'
import { SettingsPanelShell } from './SettingsPanelShell'
import { Separator } from './ui/separator'
import { Skeleton } from './ui/skeleton'
import { Switch } from './ui/switch'

export interface AISettingsPanelProps {
  client: UnifoldClient
  /**
   * 只显示一组：设置页把「分类」放在 AI 助手分组、「翻译」放在阅读与翻译分组，各自一个对话框；
   * 只显示一组时不带卡片外壳。缺省两组都显示（带卡片）。
   */
  section?: 'all' | 'classify' | 'translate'
}

export const AI_SETTINGS_QUERY_KEY = ['ai-settings'] as const

export function AISettingsPanel({ client, section = 'all' }: AISettingsPanelProps) {
  const showClassify = section !== 'translate'
  const showTranslate = section !== 'classify'
  const queryClient = useQueryClient()
  const { data, isLoading, isError } = useQuery({
    queryKey: AI_SETTINGS_QUERY_KEY,
    queryFn: () => client.getAISettings(),
  })

  const [errMsg, setErrMsg] = useState<string | null>(null)
  const [disableConfirmOpen, setDisableConfirmOpen] = useState(false)

  const syncSettings = (next?: AISettings) => {
    if (next) {
      queryClient.setQueryData(AI_SETTINGS_QUERY_KEY, next)
    } else {
      void queryClient.invalidateQueries({ queryKey: AI_SETTINGS_QUERY_KEY })
    }
  }

  const applyClassifyEnabled = async (checked: boolean) => {
    setErrMsg(null)
    try {
      const next = await client.updateAISettings({ classify_enabled: checked })
      syncSettings(next)
    } catch {
      setErrMsg(t('ai.settings.errorGeneric'))
    }
  }

  const handleToggleClassify = (checked: boolean) => {
    if (!checked) {
      setDisableConfirmOpen(true)
      return
    }
    void applyClassifyEnabled(true)
  }

  return (
    <SettingsPanelShell
      bare={section !== 'all'}
      title={t('ai.settings.title')}
      description={t('ai.settings.intro')}
      contentClassName="space-y-7"
    >
        {isLoading ? (
          <div className="space-y-3" role="status" aria-label={t('ai.settings.loading')}>
            <Skeleton className="h-6 w-40" />
            <Skeleton className="h-24 w-full" />
            <Skeleton className="h-24 w-full" />
          </div>
        ) : isError || !data ? (
          <Alert variant="destructive">
            <AlertDescription>{t('ai.settings.errorGeneric')}</AlertDescription>
          </Alert>
        ) : (
          <>
            {showClassify ? (
            <section className="space-y-4">
              <div className="border-b border-border/70 pb-3">
                <h3 className="text-sm font-semibold text-foreground">{t('ai.settings.classifyGroup')}</h3>
                <p className="mt-1 text-xs text-muted-foreground">{t('ai.settings.classifyGroupHint')}</p>
              </div>
              <AIProfileList
                group="classify"
                client={client}
                onSettingsChanged={() => void queryClient.invalidateQueries({ queryKey: AI_SETTINGS_QUERY_KEY })}
              />
              {/* 分类开关放在内凹暖釉子分组里：不套第二张白瓷卡。 */}
              <div className="flex flex-col gap-2 rounded-lg border border-porcelain-rim/70 bg-muted/35 p-4 [box-shadow:inset_0_1px_2px_0_rgb(var(--porcelain-shadow-rgb)/0.06)] sm:flex-row sm:items-center sm:justify-between">
                <div className="space-y-0.5">
                  <span id="ai-classify-enabled-label" className="text-sm font-medium leading-none">
                    {t('ai.settings.classify')}
                  </span>
                  <p className="text-xs text-muted-foreground">
                    {data.classify.configured ? t('ai.settings.classifyHint') : t('ai.settings.classifyNeedsConfig')}
                  </p>
                  <p className="text-xs text-muted-foreground tabular-nums">
                    {data.classify_enabled
                      ? t('ai.settings.classifyStatusOn', { count: data.used_today })
                      : t('ai.settings.classifyStatusOff')}
                  </p>
                </div>
                <Switch
                  id="ai-classify-enabled"
                  aria-labelledby="ai-classify-enabled-label"
                  checked={data.classify_enabled}
                  disabled={!data.classify.configured}
                  onCheckedChange={handleToggleClassify}
                />
              </div>
              <AIReclassifyPanel client={client} configured={data.classify.configured} />
            </section>
            ) : null}

            {showClassify && showTranslate ? <Separator className="bg-border/70" /> : null}

            {showTranslate ? (
            <section className="space-y-4">
              <div className="border-b border-border/70 pb-3">
                <h3 className="text-sm font-semibold text-foreground">{t('ai.settings.translateGroup')}</h3>
                <p className="mt-1 text-xs text-muted-foreground">{t('ai.settings.translateGroupHint')}</p>
              </div>
              <AIProfileList
                group="translate"
                client={client}
                onSettingsChanged={() => void queryClient.invalidateQueries({ queryKey: AI_SETTINGS_QUERY_KEY })}
              />
            </section>
            ) : null}

            <Separator className="bg-border/70" />

            <section className="space-y-3">
              <p className="text-xs text-muted-foreground tabular-nums">
                {t('ai.settings.usedToday', { count: data.used_today })}
              </p>
              {errMsg ? <Alert variant="destructive"><AlertDescription>{errMsg}</AlertDescription></Alert> : null}
            </section>
          </>
        )}
      <AlertDialog open={disableConfirmOpen} onOpenChange={setDisableConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('ai.settings.classifyDisableTitle')}</AlertDialogTitle>
            <AlertDialogDescription>{t('ai.settings.classifyDisableBody')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('ai.settings.classifyDisableCancel')}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setDisableConfirmOpen(false)
                void applyClassifyEnabled(false)
              }}
            >
              {t('ai.settings.classifyDisableConfirm')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </SettingsPanelShell>
  )
}
