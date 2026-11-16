import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { UnifoldApiError, type SystemStatusPayload } from '@unifold/shared'
import { AlertTriangle } from 'lucide-react'
import { t } from '../appI18n'
import { api } from '../auth'
import { Button } from './ui/button'

const STATUS_KEY = ['system', 'status'] as const

/**
 * 主密钥未备份的置顶警示条（docs/DECISIONS.md D-06）：在所有界面上常驻，
 * 直到管理员确认已备份。
 *
 * 外观（M8-P05）：钧红实底釉条 + 白瓷确认按钮。墨釉下实底浅钧红配反白字对比不足，
 * 故深色改用钧红浅釉底 + 钧红字（语义色一律「浅釉底 + 同色字」）。
 */
export function MasterKeyWarningBanner() {
  const queryClient = useQueryClient()

  const status = useQuery({
    queryKey: STATUS_KEY,
    queryFn: () => api.systemStatus(),
    staleTime: 30_000,
    refetchInterval: 60_000,
    retry: 1,
  })

  const ack = useMutation({
    mutationFn: () => api.ackMasterKeyBackup(),
    onSuccess: (payload) => {
      queryClient.setQueryData<SystemStatusPayload>(STATUS_KEY, (current) =>
        current ? { ...current, master_key_unbacked_up: payload.master_key_unbacked_up } : current,
      )
    },
  })

  if (!status.data?.master_key_unbacked_up) return null

  const failure =
    ack.error instanceof UnifoldApiError && (ack.error.status === 401 || ack.error.status === 403)
      ? t('banner.ackNeedLogin')
      : ack.isError
        ? t('banner.ackFailed')
        : null

  return (
    <div
      role="alert"
      className="sticky top-0 z-50 bg-destructive text-destructive-foreground shadow-[0_3px_12px_-6px_rgba(var(--porcelain-shadow-rgb)/0.55)] dark:bg-destructive-soft dark:text-destructive"
    >
      <div className="mx-auto flex max-w-5xl flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
        <div className="flex items-start gap-3">
          <AlertTriangle aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0" strokeWidth={1.9} />
          <div>
            <p className="text-sm font-semibold">{t('banner.title')}</p>
            <p className="mt-0.5 text-sm leading-relaxed text-destructive-foreground/90 dark:text-destructive/90">
              {t('banner.body')}
            </p>
            {failure ? (
              <p className="mt-1 text-xs font-medium text-destructive-foreground/80 dark:text-destructive/80">{failure}</p>
            ) : null}
          </div>
        </div>

        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={ack.isPending}
          onClick={() => ack.mutate()}
          className="shrink-0 border-transparent bg-card text-destructive shadow-porcelain-btn hover:bg-card hover:text-destructive active:bg-card"
        >
          {ack.isPending ? t('banner.acking') : t('banner.ack')}
        </Button>
      </div>
    </div>
  )
}
