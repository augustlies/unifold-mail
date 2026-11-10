import type { ApprovalStatus } from '@unifold/shared'

/** 筛选取值：某个审批状态，或 `all`（不带 status 参数，拉全部记录）。 */
export type ApprovalFilter = ApprovalStatus | 'all'

/** 各状态的中文名，筛选栏与卡片状态徽章共用。 */
export const APPROVAL_STATUS_LABELS: Record<ApprovalStatus, string> = {
  pending: '待确认',
  approved_sent: '已批准发出',
  auto_sent: '免确认直发',
  rejected: '已驳回',
  failed: '发送失败',
}

export const APPROVAL_FILTERS: ReadonlyArray<{ value: ApprovalFilter; label: string }> = [
  { value: 'all', label: '全部' },
  { value: 'pending', label: APPROVAL_STATUS_LABELS.pending },
  { value: 'approved_sent', label: APPROVAL_STATUS_LABELS.approved_sent },
  { value: 'auto_sent', label: APPROVAL_STATUS_LABELS.auto_sent },
  { value: 'rejected', label: APPROVAL_STATUS_LABELS.rejected },
  { value: 'failed', label: APPROVAL_STATUS_LABELS.failed },
]

const tabBase = 'rounded-full px-3 py-1 text-sm font-medium transition'
const tabActive = `${tabBase} bg-indigo-600 text-white shadow-sm`
const tabIdle = `${tabBase} border border-slate-300 bg-white text-slate-600 hover:bg-slate-50`

export interface ApprovalStatusFilterProps {
  value: ApprovalFilter
  onChange: (value: ApprovalFilter) => void
}

/** 发信记录状态筛选栏（全部 / 待确认 / 已批准发出 / 免确认直发 / 已驳回 / 发送失败）。 */
export function ApprovalStatusFilter({ value, onChange }: ApprovalStatusFilterProps) {
  return (
    <div role="tablist" aria-label="按状态筛选发信记录" className="flex flex-wrap gap-2">
      {APPROVAL_FILTERS.map((option) => {
        const selected = option.value === value
        return (
          <button
            key={option.value}
            type="button"
            role="tab"
            aria-selected={selected}
            className={selected ? tabActive : tabIdle}
            onClick={() => {
              if (!selected) onChange(option.value)
            }}
          >
            {option.label}
          </button>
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
    <div className="flex items-center justify-center gap-3 text-sm text-slate-500">
      <span>{`已加载 ${loaded} 条`}</span>
      {hasMore ? (
        <button
          type="button"
          disabled={loading}
          onClick={onLoadMore}
          className="inline-flex items-center justify-center rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 shadow-sm transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {loading ? '正在加载…' : '加载更多'}
        </button>
      ) : null}
    </div>
  )
}
