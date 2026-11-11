import type { ApprovalStatus } from '@unifold/shared'
import { t } from '../appI18n'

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
    <div role="tablist" aria-label={t('approvals.filter.label')} className="flex flex-wrap gap-2">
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
            {t(option.labelKey)}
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
      <span>{t('approvals.loadMore.loaded', { count: loaded })}</span>
      {hasMore ? (
        <button
          type="button"
          disabled={loading}
          onClick={onLoadMore}
          className="inline-flex items-center justify-center rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 shadow-sm transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {loading ? t('approvals.loadMore.loading') : t('approvals.loadMore.more')}
        </button>
      ) : null}
    </div>
  )
}
