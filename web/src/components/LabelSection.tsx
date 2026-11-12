import { Tag } from 'lucide-react'
import { t } from '../appI18n'
import { Badge } from './ui/badge'

export interface LabelChipProps {
  name: string
  color?: string
}

/** 邮件分类标签徽章（供后续标签接口接入时复用）。 */
export function LabelChip({ name, color }: LabelChipProps) {
  return (
    <Badge variant="secondary" className="gap-1.5 font-normal">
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
      <div className="flex flex-col items-start gap-1.5 rounded-md border border-dashed border-border px-3 py-2.5">
        <Tag aria-hidden="true" className="h-6 w-6 text-muted-foreground" strokeWidth={1.75} />
        <p className="text-xs leading-relaxed text-muted-foreground">{t('labels.empty')}</p>
      </div>
    </section>
  )
}
