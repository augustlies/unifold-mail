import type { ReactNode } from 'react'
import { cn } from '../../lib/utils'
import type { SettingsGroupId, SettingsRowId } from '../SecuritySettingsTabs'
import { buttonVariants } from '../ui/button'
import { Card } from '../ui/card'

export interface SettingsGroupProps {
  id: SettingsGroupId
  title: string
  /** 深链接落到本组时短暂加一圈焦点色描边。 */
  highlighted?: boolean
  children: ReactNode
}

/** 一个设置分组：小标题 + 一张白瓷卡里的行列表（系统设置式的内嵌列表）。 */
export function SettingsGroup({ id, title, highlighted = false, children }: SettingsGroupProps) {
  const headingId = `settings-group-${id}-title`
  return (
    <section
      id={`settings-group-${id}`}
      aria-labelledby={headingId}
      data-testid={`settings-group-${id}`}
      data-highlighted={highlighted ? 'true' : undefined}
      className="scroll-mt-6"
    >
      <h2 id={headingId} className="mb-2 px-1 text-[13px] font-medium text-muted-foreground">
        {title}
      </h2>
      <Card
        className={cn(
          'overflow-hidden transition-[box-shadow] duration-200 ease-out',
          highlighted && 'ring-2 ring-ring/60 ring-offset-2 ring-offset-background',
        )}
      >
        <ul className="divide-y divide-border">{children}</ul>
      </Card>
    </section>
  )
}

export interface SettingsRowProps {
  id: SettingsRowId
  label: string
  /** 当前值：灰字、单行截断。 */
  value?: string
  /** 值是用户名、地址这类等宽数据时为 true。 */
  monoValue?: boolean
  /** 行尾动作文案（修改 / 管理 / 查看…）；给了 `onActivate` 才渲染。 */
  actionLabel?: string
  onActivate?: () => void
  /** 行内控件（皮肤、亮暗、语言）：有它时整行不是按钮。 */
  control?: ReactNode
  /** 危险动作（退出登录）：行尾文字用钧红。 */
  danger?: boolean
}

const ROW_BOX = 'flex min-h-11 w-full items-center gap-3 px-4 py-2.5'

function RowText({ id, label, value, monoValue }: Pick<SettingsRowProps, 'id' | 'label' | 'value' | 'monoValue'>) {
  return (
    <span className="flex min-w-0 flex-1 flex-col gap-0.5 sm:flex-row sm:items-center sm:gap-4">
      <span id={`settings-row-${id}-label`} className="shrink-0 text-sm text-foreground">
        {label}
      </span>
      {value ? (
        <span
          title={value}
          className={cn(
            'min-w-0 truncate text-[13px] text-muted-foreground sm:ml-auto sm:text-right',
            monoValue && 'font-mono',
          )}
        >
          {value}
        </span>
      ) : null}
    </span>
  )
}

/** 一行设置：名字 · 当前值 · 行尾动作；整行是一个按钮（一个 Tab 停靠点），或左名右控件。 */
export function SettingsRow({ id, label, value, monoValue, actionLabel, onActivate, control, danger }: SettingsRowProps) {
  if (control) {
    return (
      <li data-settings-row={id} className={cn(ROW_BOX, 'flex-wrap justify-between')}>
        <RowText id={id} label={label} value={value} monoValue={monoValue} />
        <div className="max-w-full shrink-0">{control}</div>
      </li>
    )
  }
  if (!onActivate) {
    return (
      <li data-settings-row={id} className={ROW_BOX}>
        <RowText id={id} label={label} value={value} monoValue={monoValue} />
      </li>
    )
  }
  return (
    <li data-settings-row={id}>
      <button
        type="button"
        onClick={onActivate}
        className={cn(
          ROW_BOX,
          'group text-left transition-colors duration-150 ease-out hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
        )}
      >
        <RowText id={id} label={label} value={value} monoValue={monoValue} />
        {actionLabel ? (
          <span
            className={cn(
              buttonVariants({ variant: 'outline', size: 'sm' }),
              'pointer-events-none shrink-0 group-hover:bg-porcelain-raised',
              danger && 'text-destructive',
            )}
          >
            {actionLabel}
          </span>
        ) : null}
      </button>
    </li>
  )
}
