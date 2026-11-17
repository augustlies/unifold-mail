import type { ReactNode } from 'react'
import { cn } from '../../lib/utils'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../ui/dialog'

export interface SettingsRowDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  /** 唯一一句防误操作提示（如改密码会登出所有设备）。 */
  hint?: string
  size?: 'narrow' | 'wide'
  /** 关闭后把焦点还给打开它的那一行（受控打开时 Radix 没有 Trigger 可还）。 */
  returnFocusTo?: () => HTMLElement | null
  children: ReactNode
}

/** 设置行的小对话框：窄的放表单，宽的放列表；内容超高时对话框内滚动。 */
export function SettingsRowDialog({ open, onOpenChange, title, hint, size = 'narrow', returnFocusTo, children }: SettingsRowDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        // 没有提示语时显式置空，避免 Radix 的缺少 Description 警告；有提示语时交给 Radix 自动关联。
        {...(hint ? {} : { 'aria-describedby': undefined })}
        onCloseAutoFocus={(event) => {
          const target = returnFocusTo?.()
          if (!target) return
          event.preventDefault()
          target.focus()
        }}
        className={cn('flex max-h-[85vh] flex-col gap-4', size === 'wide' ? 'max-w-3xl' : 'max-w-md')}
      >
        <DialogHeader className="pr-6">
          <DialogTitle>{title}</DialogTitle>
          {hint ? <DialogDescription>{hint}</DialogDescription> : null}
        </DialogHeader>
        <div className="-mx-6 min-h-0 flex-1 overflow-y-auto px-6 pb-1">{children}</div>
      </DialogContent>
    </Dialog>
  )
}
