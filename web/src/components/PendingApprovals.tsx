import { type UnifoldClient } from '@unifold/shared'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { t } from '../appI18n'
import { RollingNumber } from './cult/RollingNumber'
import { Badge } from './ui/badge'

const APPROVAL_EVENTS = new Set([
  'approval.pending',
  'approval.approved',
  'approval.rejected',
  'approval.failed',
])

/** 待审批计数的 react-query key 与请求（设置页「发信审批记录」行共用缓存，不另订阅事件）。 */
export const PENDING_APPROVAL_COUNT_KEY = ['approvals', 'list', 'pending-count'] as const
export const PENDING_APPROVAL_COUNT_LIMIT = 200

export function usePendingApprovalCount(client: UnifoldClient, enabled = true): number {
  const queryClient = useQueryClient()

  const query = useQuery({
    queryKey: PENDING_APPROVAL_COUNT_KEY,
    queryFn: () => client.listApprovals({ status: 'pending', limit: PENDING_APPROVAL_COUNT_LIMIT }),
    enabled,
    refetchInterval: 30_000,
    refetchOnWindowFocus: true,
  })

  useEffect(() => {
    if (!enabled) return
    const subscription = client.subscribeEvents((event) => {
      if (APPROVAL_EVENTS.has(event.type)) {
        void queryClient.invalidateQueries({ queryKey: ['approvals'] })
      }
    })
    return () => subscription.close()
  }, [client, enabled, queryClient])

  return query.data?.approvals.length ?? 0
}

export function openApprovalsView(approvalId?: string): void {
  const params = new URLSearchParams({ view: 'approvals' })
  if (approvalId) params.set('approval', approvalId)
  window.history.pushState(null, '', `/?${params.toString()}`)
  window.dispatchEvent(
    new CustomEvent('unifold:view', {
      detail: { view: 'approvals', approvalId },
    }),
  )
}

/** 待审批角标：琥珀浅釉胶囊 + 白瓷滚动数字（M8-P05），0 不显示、>99 显示 `99+`。 */
export function PendingCountBadge({ count }: { count: number }) {
  if (count <= 0) return null
  return (
    <Badge
      aria-label={t('nav.pendingCount', { count })}
      variant="warning"
      data-badge="pending"
      className="ml-auto h-5 min-w-5 justify-center rounded-pill border-transparent bg-warning-soft px-1.5 py-0 text-[11px] font-semibold leading-none hover:bg-warning-soft"
    >
      <RollingNumber value={count} />
    </Badge>
  )
}
