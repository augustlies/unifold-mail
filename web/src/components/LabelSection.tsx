import { Tag } from 'lucide-react'
import { t } from '../appI18n'
import { cn } from '../lib/utils'
import { Badge } from './ui/badge'

export interface LabelChipProps {
  name: string
  color?: string
}

/** 标签行内凹白瓷槽：与侧栏选中槽同一套釉面厚度（暖釉底 + 顶部内投影），不叠外阴影。 */
const LABEL_GROOVE = 'bg-muted [box-shadow:inset_0_1px_2px_0_rgb(var(--porcelain-shadow-rgb)/0.08)]'

/** 邮件分类标签徽章（供后续标签接口接入时复用）。 */
export function LabelChip({ name, color }: LabelChipProps) {
  return (
    <Badge variant="secondary" className={cn('gap-1.5 border-porcelain-rim/60 font-normal', LABEL_GROOVE)}>
      {color ? (
        <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: color }} />
      ) : null}
      <span>{name}</span>
    </Badge>
  )
}

/** 侧栏「标签」分区占位：后端暂无标签接口，仅按 DESIGN.md 展示空状态说明。 */
export function LabelSection() {
  return (
    <section aria-label={t('labels.title')}>
      <h2 className="flex h-5 items-center px-2 pb-1 text-xs font-normal text-muted-foreground">
        {t('labels.title')}
      </h2>
      <div className={cn('flex flex-col items-start gap-1.5 rounded-md border border-dashed border-porcelain-rim px-3 py-2.5', LABEL_GROOVE)}>
        <Tag aria-hidden="true" className="h-6 w-6 text-muted-foreground" strokeWidth={1.75} />
        <p className="text-xs leading-relaxed text-muted-foreground">{t('labels.empty')}</p>
      </div>
    </section>
  )
}
