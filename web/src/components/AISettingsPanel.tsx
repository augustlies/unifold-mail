import type { AISettings, UnifoldClient } from '@unifold/shared'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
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
import { Button } from './ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './ui/card'
import { Input } from './ui/input'
import { Label } from './ui/label'
import { Separator } from './ui/separator'
import { Skeleton } from './ui/skeleton'
import { Switch } from './ui/switch'

export interface AISettingsPanelProps {
  client: UnifoldClient
}

export const AI_SETTINGS_QUERY_KEY = ['ai-settings'] as const

export function AISettingsPanel({ client }: AISettingsPanelProps) {
  const queryClient = useQueryClient()
  const { data, isLoading, isError } = useQuery({
    queryKey: AI_SETTINGS_QUERY_KEY,
    queryFn: () => client.getAISettings(),
  })

  const [limitInput, setLimitInput] = useState('200')
  const [limitBusy, setLimitBusy] = useState(false)
  const [limitMsg, setLimitMsg] = useState<string | null>(null)
  const [limitErr, setLimitErr] = useState<string | null>(null)
  const [disableConfirmOpen, setDisableConfirmOpen] = useState(false)

  useEffect(() => {
    if (data) setLimitInput(String(data.daily_limit))
  }, [data])

  const syncSettings = (next?: AISettings) => {
    if (next) {
      queryClient.setQueryData(AI_SETTINGS_QUERY_KEY, next)
    } else {
      void queryClient.invalidateQueries({ queryKey: AI_SETTINGS_QUERY_KEY })
    }
  }

  const applyClassifyEnabled = async (checked: boolean) => {
    setLimitErr(null)
    try {
      const next = await client.updateAISettings({ classify_enabled: checked })
      syncSettings(next)
    } catch {
      setLimitErr(t('ai.settings.errorGeneric'))
    }
  }

  const handleToggleClassify = (checked: boolean) => {
    if (!checked) {
      setDisableConfirmOpen(true)
      return
    }
    void applyClassifyEnabled(true)
  }

  const handleSaveLimit = async () => {
    setLimitMsg(null)
    setLimitErr(null)
    const parsed = Number.parseInt(limitInput, 10)
    if (!Number.isFinite(parsed) || parsed < 1 || parsed > 5000) {
      setLimitErr(t('ai.settings.errorGeneric'))
      return
    }
    setLimitBusy(true)
    try {
      const next = await client.updateAISettings({ daily_limit: parsed })
      syncSettings(next)
      setLimitMsg(t('ai.settings.saved'))
    } catch (err) {
      const apiErr = err as { status?: number; message?: string }
      setLimitErr(apiErr.status === 400 && apiErr.message ? apiErr.message : t('ai.settings.errorGeneric'))
    } finally {
      setLimitBusy(false)
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('ai.settings.title')}</CardTitle>
        <CardDescription>{t('ai.settings.intro')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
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
            <section className="space-y-4">
              <div>
                <h3 className="text-sm font-semibold">{t('ai.settings.classifyGroup')}</h3>
                <p className="text-xs text-muted-foreground">{t('ai.settings.classifyGroupHint')}</p>
              </div>
              <AIProfileList
                group="classify"
                client={client}
                onSettingsChanged={() => void queryClient.invalidateQueries({ queryKey: AI_SETTINGS_QUERY_KEY })}
              />
              <div className="flex flex-col gap-2 rounded-md border p-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="space-y-0.5">
                  <span id="ai-classify-enabled-label" className="text-sm font-medium leading-none">
                    {t('ai.settings.classify')}
                  </span>
                  <p className="text-xs text-muted-foreground">
                    {data.classify.configured ? t('ai.settings.classifyHint') : t('ai.settings.classifyNeedsConfig')}
                  </p>
                  <p className="text-xs text-muted-foreground">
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

            <Separator />

            <section className="space-y-4">
              <div>
                <h3 className="text-sm font-semibold">{t('ai.settings.translateGroup')}</h3>
                <p className="text-xs text-muted-foreground">{t('ai.settings.translateGroupHint')}</p>
              </div>
              <AIProfileList
                group="translate"
                client={client}
                onSettingsChanged={() => void queryClient.invalidateQueries({ queryKey: AI_SETTINGS_QUERY_KEY })}
              />
            </section>

            <Separator />

            <section className="space-y-3">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                <div className="space-y-1.5">
                  <Label htmlFor="ai-daily-limit">{t('ai.settings.dailyLimit')}</Label>
                  <Input
                    id="ai-daily-limit"
                    type="number"
                    min={1}
                    max={5000}
                    value={limitInput}
                    onChange={(e) => setLimitInput(e.target.value)}
                    className="w-full sm:w-36"
                  />
                </div>
                <Button type="button" variant="outline" className="min-h-10 w-full sm:w-auto" disabled={limitBusy} onClick={handleSaveLimit}>
                  {limitBusy ? t('ai.settings.saving') : t('ai.settings.save')}
                </Button>
                <span className="text-xs text-muted-foreground sm:pb-2.5">
                  {t('ai.settings.usedToday', { count: data.used_today })}
                </span>
              </div>
              {limitMsg ? <Alert role="status"><AlertDescription>{limitMsg}</AlertDescription></Alert> : null}
              {limitErr ? <Alert variant="destructive"><AlertDescription>{limitErr}</AlertDescription></Alert> : null}
            </section>
          </>
        )}
      </CardContent>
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
    </Card>
  )
}
