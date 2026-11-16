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
      className="flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-border/70 px-4 py-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      {FILTERS.map((item) => {
        const active = value === item.category
        return (
          <button key={item.labelKey} type="button" aria-pressed={active}
            onClick={() => onChange(item.category)}
            className={cn(
              // 触控收口（M8-P18）：手机端胶囊抬到 40px 触控高，桌面（lg）保持 30px 紧凑外观。
              'inline-flex min-h-10 shrink-0 items-center justify-center rounded-full border px-2.5 py-1 text-[12.5px] leading-5 transition-[color,background-color,border-color,box-shadow] duration-150 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:min-h-0',
              active
                ? 'border-transparent bg-porcelain-raised font-semibold text-foreground shadow-porcelain-btn'
                : 'border-input/70 bg-card/60 text-muted-foreground hover:border-input hover:bg-card hover:text-foreground',
            )}>
            {t(item.labelKey)}
          </button>
        )
      })}
    </div>
  )
}
