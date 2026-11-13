import type { AIReclassifyJob, AIReclassifyRange, UnifoldClient } from '@unifold/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { t } from '../appI18n'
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

export interface AIReclassifyPanelProps {
  client: UnifoldClient
  configured: boolean
}

const RANGES: Array<{ value: AIReclassifyRange; labelKey: string }> = [
  { value: '7d', labelKey: 'ai.reclassify.range7d' },
  { value: '30d', labelKey: 'ai.reclassify.range30d' },
  { value: 'all', labelKey: 'ai.reclassify.rangeAll' },
]

function isActiveStatus(status?: AIReclassifyJob['status']): boolean {
  return status === 'running' || status === 'waiting_quota'
}

function statusText(job: AIReclassifyJob): string {
  const done = job.done ?? 0
  const total = job.total ?? 0
  switch (job.status) {
    case 'running':
      return t('ai.reclassify.statusRunning', { done, total })
    case 'waiting_quota':
      return t('ai.reclassify.statusWaitingQuota', { done, total })
    case 'done':
      return t('ai.reclassify.statusDone', { done, total })
    case 'stopped':
      return t('ai.reclassify.statusStopped', { done, total })
    case 'failed':
      return t('ai.reclassify.statusFailed', { reason: job.last_error || t('ai.reclassify.errorGeneric') })
    default:
      return ''
  }
}

export function AIReclassifyPanel({ client, configured }: AIReclassifyPanelProps) {
  const queryClient = useQueryClient()
  const [range, setRange] = useState<AIReclassifyRange>('7d')
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [actionErr, setActionErr] = useState<string | null>(null)
  const lastProgressRef = useRef<string>('')

  const jobQuery = useQuery({
    queryKey: ['ai-reclassify-job'],
    queryFn: () => client.getAIReclassify(),
    enabled: configured,
    refetchInterval: (q) => (isActiveStatus(q.state.data?.status) ? 5000 : false),
  })

  const estimateQuery = useQuery({
    queryKey: ['ai-reclassify-estimate', range],
    queryFn: () => client.estimateAIReclassify(range),
    enabled: configured,
  })

  const job = jobQuery.data
  const active = isActiveStatus(job?.status)

  useEffect(() => {
    if (!job || job.status === 'none') return
    const key = `${job.status}:${job.done ?? 0}:${job.total ?? 0}`
    if (lastProgressRef.current && lastProgressRef.current !== key) {
      void queryClient.invalidateQueries({ queryKey: ['messages'] })
    }
    lastProgressRef.current = key
  }, [job, queryClient])

  const startMutation = useMutation({
    mutationFn: () => client.startAIReclassify(range),
    onSuccess: (next) => {
      setActionErr(null)
      queryClient.setQueryData(['ai-reclassify-job'], next)
      void queryClient.invalidateQueries({ queryKey: ['messages'] })
    },
    onError: () => {
      setActionErr(t('ai.reclassify.errorGeneric'))
    },
  })

  const stopMutation = useMutation({
    mutationFn: () => client.stopAIReclassify(),
    onSuccess: () => {
      setActionErr(null)
      void queryClient.invalidateQueries({ queryKey: ['ai-reclassify-job'] })
    },
    onError: () => {
      setActionErr(t('ai.reclassify.errorGeneric'))
    },
  })

  const total = job?.total ?? 0
  const done = job?.done ?? 0
  const pct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0

  return (
    <div className="space-y-3 rounded-md border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-medium">{t('ai.reclassify.title')}</span>
        {!configured ? (
          <span className="text-xs text-muted-foreground">{t('ai.reclassify.needsConfig')}</span>
        ) : null}
      </div>

      <div className="flex flex-wrap gap-2">
        {RANGES.map((item) => (
          <Button
            key={item.value}
            type="button"
            size="sm"
            variant={range === item.value ? 'default' : 'outline'}
            disabled={!configured || active}
            onClick={() => setRange(item.value)}
          >
            {t(item.labelKey)}
          </Button>
        ))}
      </div>

      {configured ? (
        <p className="text-xs text-muted-foreground">
          {estimateQuery.isLoading
            ? t('ai.reclassify.estimating')
            : estimateQuery.data
              ? t('ai.reclassify.estimate', {
                  messages: estimateQuery.data.messages,
                  calls: estimateQuery.data.calls,
                  remaining: estimateQuery.data.remaining_today,
                  days: estimateQuery.data.days_needed,
                })
              : null}
        </p>
      ) : null}

      {job && job.status !== 'none' ? (
        <div className="space-y-1.5">
          <div className="h-2 w-full overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
            <div className="h-full bg-primary transition-all" style={{ width: `${pct}%` }} />
          </div>
          <p className="text-xs text-muted-foreground">{statusText(job)}</p>
        </div>
      ) : null}

      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          disabled={!configured || active || startMutation.isPending}
          onClick={() => setConfirmOpen(true)}
        >
          {t('ai.reclassify.start')}
        </Button>
        {active ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={stopMutation.isPending}
            onClick={() => stopMutation.mutate()}
          >
            {stopMutation.isPending ? t('ai.reclassify.stopping') : t('ai.reclassify.stop')}
          </Button>
        ) : null}
      </div>

      {actionErr ? (
        <Alert variant="destructive">
          <AlertDescription>{actionErr}</AlertDescription>
        </Alert>
      ) : null}

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('ai.reclassify.confirmTitle')}</AlertDialogTitle>
            <AlertDialogDescription>{t('ai.reclassify.confirmBody')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('ai.reclassify.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setConfirmOpen(false)
                startMutation.mutate()
              }}
            >
              {t('ai.reclassify.confirmAction')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
