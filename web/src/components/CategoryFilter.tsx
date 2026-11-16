import { t } from '../appI18n'
import { cn } from '../lib/utils'
import type { SmartCategory } from './Sidebar'

const FILTERS: ReadonlyArray<{ category?: SmartCategory; labelKey: string }> = [
  { labelKey: 'mail.categoryFilter.all' },
  { category: 'important', labelKey: 'mail.categoryFilter.important' },
  { category: 'promo', labelKey: 'mail.categoryFilter.promo' },
  { category: 'billing', labelKey: 'mail.categoryFilter.billing' },
  { category: 'otp', labelKey: 'mail.categoryFilter.otp' },
  { category: 'other', labelKey: 'mail.categoryFilter.other' },
]

/** 单邮箱视图的分类筛选条：在当前邮箱的当前文件夹内按 AI 分类收窄列表。 */
export function CategoryFilter({ value, onChange }: {
  value?: SmartCategory
  onChange: (category?: SmartCategory) => void
}) {
  return (
    <div data-testid="category-filter" aria-label={t('mail.categoryFilter.label')}
      className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-border px-4 py-1.5">
      {FILTERS.map((item) => {
        const active = value === item.category
        return (
          <button key={item.labelKey} type="button" aria-pressed={active}
            onClick={() => onChange(item.category)}
            className={cn(
              'shrink-0 rounded-md px-2 py-1 text-[12.5px] leading-5 transition-colors duration-150 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              active
                ? 'bg-selected font-semibold text-foreground'
                : 'text-muted-foreground hover:bg-muted hover:text-foreground',
            )}>
            {t(item.labelKey)}
          </button>
        )
      })}
    </div>
  )
}
