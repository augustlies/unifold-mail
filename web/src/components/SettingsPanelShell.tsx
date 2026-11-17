import type { ReactNode } from 'react'
import { cn } from '../lib/utils'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './ui/card'

export interface SettingsPanelShellProps {
  /** 放进设置页对话框时为 true：去掉白瓷卡与卡头（标题由对话框给出），只留内容。 */
  bare?: boolean
  title: ReactNode
  description?: ReactNode
  className?: string
  headerClassName?: string
  contentClassName?: string
  children: ReactNode
}

/** 设置面板外壳：独立页面里是一张白瓷卡，设置对话框里是无边框的内容块（不在对话框里再套卡）。 */
export function SettingsPanelShell({
  bare = false,
  title,
  description,
  className,
  headerClassName = 'pb-4',
  contentClassName,
  children,
}: SettingsPanelShellProps) {
  if (bare) return <div className={cn('min-w-0', contentClassName)}>{children}</div>
  return (
    <Card className={className}>
      <CardHeader className={headerClassName}>
        <CardTitle className="text-base">{title}</CardTitle>
        {description ? <CardDescription>{description}</CardDescription> : null}
      </CardHeader>
      <CardContent className={contentClassName}>{children}</CardContent>
    </Card>
  )
}
