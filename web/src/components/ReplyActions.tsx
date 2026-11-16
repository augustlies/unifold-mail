import type { MessageDetail } from '@unifold/shared'
import { Forward, Reply, ReplyAll, type LucideIcon } from 'lucide-react'
import { t } from '../appI18n'
import { useCompose } from '../hooks/useCompose'
import type { ComposeMode } from '../lib/composeInit'
import { cn } from '../lib/utils'
import { Button } from './ui/button'

export interface ReplyActionsProps {
  detail: MessageDetail
  className?: string
}

// 白瓷次级按钮：--card 底 + --input 瓷边 + 令牌按钮阴影；手机 40px 触控高、桌面 32px 紧凑，窄屏只留图标。
const ACTION_BUTTON = 'h-10 w-10 border-input bg-card px-0 text-foreground shadow-porcelain-btn hover:bg-porcelain-raised hover:text-foreground sm:h-8 sm:w-auto sm:px-2.5'

const ACTIONS: { mode: ComposeMode; icon: LucideIcon; labelKey: string }[] = [
  { mode: 'reply', icon: Reply, labelKey: 'compose.title.reply' },
  { mode: 'reply_all', icon: ReplyAll, labelKey: 'compose.title.reply_all' },
  { mode: 'forward', icon: Forward, labelKey: 'compose.title.forward' },
]

/** 读信回复/回复全部/转发按钮组：白瓷次级按钮，手机 40px 触控、桌面 32px 紧凑，窄屏收为方形图标，带 aria-label 与 title。 */
export function ReplyActions({ detail, className }: ReplyActionsProps) {
  const open = useCompose((s) => s.openCompose)

  return (
    <div className={cn('flex flex-nowrap items-center gap-1.5 sm:gap-1', className)}>
      {ACTIONS.map(({ mode, icon: Icon, labelKey }) => {
        const label = t(labelKey)
        return (
          <Button
            key={mode}
            type="button"
            variant="outline"
            size="sm"
            aria-label={label}
            title={label}
            className={ACTION_BUTTON}
            onClick={() => open(mode, detail)}
          >
            <Icon aria-hidden="true" className="h-4 w-4 sm:mr-1 sm:h-3.5 sm:w-3.5" strokeWidth={1.75} />
            <span className="hidden sm:inline">{label}</span>
          </Button>
        )
      })}
    </div>
  )
}
