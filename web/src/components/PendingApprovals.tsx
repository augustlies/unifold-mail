import { type UnifoldClient } from '@unifold/shared'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { t } from '../appI18n'
import { Badge } from './ui/badge'

const APPROVAL_EVENTS = new Set([
  'approval.pending',
  'approval.approved',
  'approval.rejected',
  'approval.failed',
])

export function usePendingApprovalCount(client: UnifoldClient, enabled = true): number {
  const queryClient = useQueryClient()

  const query = useQuery({
    queryKey: ['approvals', 'list', 'pending-count'],
    queryFn: () => client.listApprovals({ status: 'pending', limit: 200 }),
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

export function PendingCountBadge({ count }: { count: number }) {
  if (count <= 0) return null
  const label = count > 99 ? '99+' : String(count)
  return (
    <Badge
      aria-label={t('nav.pendingCount', { count })}
      className="v7-approval-badge ml-auto h-5 min-w-5 justify-center border-transparent bg-accent px-1.5 py-0 text-[11px] font-semibold tabular-nums text-accent-foreground hover:bg-accent"
    >
      {label}
    </Badge>
  )
}
