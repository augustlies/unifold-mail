import type { MessageDetail } from '@unifold/shared'
import { Forward, Reply, ReplyAll } from 'lucide-react'
import { t } from '../appI18n'
import { useCompose } from '../hooks/useCompose'
import { cn } from '../lib/utils'
import { Button } from './ui/button'

export interface ReplyActionsProps {
  detail: MessageDetail
  className?: string
}

/** 读信回复/回复全部/转发按钮组：窄屏收为 36×36 方形图标按钮，带 aria-label 与 title。 */
export function ReplyActions({ detail, className }: ReplyActionsProps) {
  const open = useCompose((s) => s.openCompose)
  const replyLabel = t('compose.title.reply')
  const replyAllLabel = t('compose.title.reply_all')
  const forwardLabel = t('compose.title.forward')

  return (
    <div className={cn('flex flex-nowrap items-center gap-1', className)}>
      <Button
        type="button"
        variant="outline"
        size="sm"
        aria-label={replyLabel}
        title={replyLabel}
        className="h-9 w-9 px-0 sm:w-auto sm:px-3"
        onClick={() => open('reply', detail)}
      >
        <Reply aria-hidden="true" className="h-3.5 w-3.5 sm:mr-1" strokeWidth={1.75} />
        <span className="hidden sm:inline">{replyLabel}</span>
      </Button>
      <Button
        type="button"
        variant="outline"
        size="sm"
        aria-label={replyAllLabel}
        title={replyAllLabel}
        className="h-9 w-9 px-0 sm:w-auto sm:px-3"
        onClick={() => open('reply_all', detail)}
      >
        <ReplyAll aria-hidden="true" className="h-3.5 w-3.5 sm:mr-1" strokeWidth={1.75} />
        <span className="hidden sm:inline">{replyAllLabel}</span>
      </Button>
      <Button
        type="button"
        variant="outline"
        size="sm"
        aria-label={forwardLabel}
        title={forwardLabel}
        className="h-9 w-9 px-0 sm:w-auto sm:px-3"
        onClick={() => open('forward', detail)}
      >
        <Forward aria-hidden="true" className="h-3.5 w-3.5 sm:mr-1" strokeWidth={1.75} />
        <span className="hidden sm:inline">{forwardLabel}</span>
      </Button>
    </div>
  )
}
