import type { ApprovalStatus } from '@unifold/shared'
import { Loader2 } from 'lucide-react'
import { motion } from 'motion/react'
import { useRef, type KeyboardEvent } from 'react'
import { t } from '../appI18n'
import { Button } from '../components/ui/button'
import { usePorcelainMotion } from '../lib/motion'
import { cn } from '../lib/utils'

/** 筛选取值：某个审批状态，或 `all`（不带 status 参数，拉全部记录）。 */
export type ApprovalFilter = ApprovalStatus | 'all'

/** 各状态的词典 key，筛选栏与卡片状态徽章共用；渲染时再取词。 */
export const APPROVAL_STATUS_LABEL_KEYS: Record<ApprovalStatus, string> = {
  pending: 'approvals.status.pending',
  approved_sent: 'approvals.status.approved_sent',
  auto_sent: 'approvals.status.auto_sent',
  rejected: 'approvals.status.rejected',
  failed: 'approvals.status.failed',
}

/** 状态徽章文案（按当前界面语言取词）。 */
export function approvalStatusLabel(status: ApprovalStatus): string {
  return t(APPROVAL_STATUS_LABEL_KEYS[status])
}

export const APPROVAL_FILTERS: ReadonlyArray<{ value: ApprovalFilter; labelKey: string }> = [
  { value: 'all', labelKey: 'approvals.filter.all' },
  { value: 'pending', labelKey: APPROVAL_STATUS_LABEL_KEYS.pending },
  { value: 'approved_sent', labelKey: APPROVAL_STATUS_LABEL_KEYS.approved_sent },
  { value: 'auto_sent', labelKey: APPROVAL_STATUS_LABEL_KEYS.auto_sent },
  { value: 'rejected', labelKey: APPROVAL_STATUS_LABEL_KEYS.rejected },
  { value: 'failed', labelKey: APPROVAL_STATUS_LABEL_KEYS.failed },
]

export interface ApprovalStatusFilterProps {
  value: ApprovalFilter
  onChange: (value: ApprovalFilter) => void
}

/** 左右方向键与 Home/End 在筛选项之间移动焦点并切换（roving tabindex）。 */
function nextIndex(key: string, current: number, count: number): number | null {
  if (key === 'ArrowRight' || key === 'ArrowDown') return (current + 1) % count
  if (key === 'ArrowLeft' || key === 'ArrowUp') return (current - 1 + count) % count
  if (key === 'Home') return 0
  if (key === 'End') return count - 1
  return null
}

/**
 * 发信记录状态筛选栏（全部 / 待确认 / 已批准发出 / 免确认直发 / 已驳回 / 发送失败）：
 * 内凹瓷槽 + `SPRING_TAB_PILL` 滑动的凸起白瓷块，`role=tablist/tab`，Tab 键进入当前项，
 * 方向键与 Home/End 切换；减少动效时关闭滑块位移，直接切换激活底色。
 */
export function ApprovalStatusFilter({ value, onChange }: ApprovalStatusFilterProps) {
  const refs = useRef<Array<HTMLButtonElement | null>>([])
  const { tabPill } = usePorcelainMotion()
  const selectedIndex = Math.max(0, APPROVAL_FILTERS.findIndex((option) => option.value === value))

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const target = nextIndex(event.key, selectedIndex, APPROVAL_FILTERS.length)
    const option = target === null ? undefined : APPROVAL_FILTERS[target]
    if (target === null || !option) return
    event.preventDefault()
    refs.current[target]?.focus()
    if (target !== selectedIndex) onChange(option.value)
  }

  return (
    <div
      role="tablist"
      aria-label={t('approvals.filter.label')}
      className="inline-flex max-w-full flex-wrap items-center gap-1 rounded-full bg-muted p-1 [box-shadow:inset_0_1px_2px_0_rgb(var(--porcelain-shadow-rgb)/0.12)]"
      onKeyDown={onKeyDown}
    >
      {APPROVAL_FILTERS.map((option, index) => {
        const selected = index === selectedIndex
        return (
          <Button
            key={option.value}
            ref={(node) => { refs.current[index] = node }}
            type="button"
            role="tab"
            size="sm"
            variant="ghost"
            aria-selected={selected}
            tabIndex={selected ? 0 : -1}
            className={cn(
              'relative h-8 rounded-full px-3 text-xs font-medium transition-colors duration-150 hover:bg-transparent',
              selected ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
            )}
            onClick={() => {
              if (!selected) onChange(option.value)
            }}
          >
            {selected ? (
              <motion.span
                layoutId="approval-status-pill"
                aria-hidden="true"
                transition={tabPill}
                className="absolute inset-0 rounded-full bg-porcelain-raised shadow-porcelain-btn"
              />
            ) : null}
            <span className="relative z-10">{t(option.labelKey)}</span>
          </Button>
        )
      })}
    </div>
  )
}

export interface LoadMoreButtonProps {
  /** 已加载条数，显示在按钮旁。 */
  loaded: number
  hasMore: boolean
  loading: boolean
  onLoadMore: () => void
}

/** 列表底部的「加载更多」按钮与已加载计数；没有下一页时只显示计数。 */
export function LoadMoreButton({ loaded, hasMore, loading, onLoadMore }: LoadMoreButtonProps) {
  if (loaded === 0) return null
  return (
    <div className="flex items-center justify-center gap-3 text-sm text-muted-foreground">
      <span className="tabular-nums">{t('approvals.loadMore.loaded', { count: loaded })}</span>
      {hasMore ? (
        <Button type="button" variant="outline" size="sm" disabled={loading} onClick={onLoadMore}>
          {loading ? <Loader2 strokeWidth={1.75} className="animate-spin" aria-hidden="true" /> : null}
          {loading ? t('approvals.loadMore.loading') : t('approvals.loadMore.more')}
        </Button>
      ) : null}
    </div>
  )
}
