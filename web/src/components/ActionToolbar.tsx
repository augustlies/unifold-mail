import type { Account, BatchActionType, Folder, MessageSummary } from '@unifold/shared'
import { useEffect, useState } from 'react'
import { Archive, ChevronDown, MailCheck, MailOpen, Star, StarOff, Trash2, type LucideIcon } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { t } from '../appI18n'
import { EASE_OUT_EXPO, usePorcelainMotion } from '../lib/motion'
import { folderLabel } from './FolderTabs'
import { Alert } from './ui/alert'
import { Button } from './ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from './ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from './ui/tooltip'

export interface ActionToolbarProps {
  /** 当前列表或上下文中可见的邮件摘要（用于全选与智能判断已读/星标切换方向）。 */
  messages: MessageSummary[]
  /** 已选中的邮件 ID 集合。 */
  selectedIds: string[]
  /** 当前右侧正在阅读的邮件 ID（当未勾选复选框时，可作为单封操作与快捷键的目标）。 */
  activeMessageId?: string | null
  /** 当前视图的文件夹角色（如 `inbox`、`trash`、`junk`）。 */
  folderRole: string
  /** 可供「移动到文件夹」下拉选择的文件夹列表。 */
  folders?: Folder[]
  /** 邮箱账号列表（用于在移动菜单分组标题中显示邮箱地址）。 */
  accounts?: Account[]
  /** 正在提交整理请求时禁用按钮重复触发（乐观更新仍立即呈现）。 */
  disabled?: boolean
  /** 最近一次整理失败时的错误横幅提示。 */
  errorMessage?: string | null
  /** 切换全选或取消全选。 */
  onToggleSelectAll: () => void
  /** 触发批量整理动作。 */
  onAction: (action: BatchActionType, targetFolderId?: string, targetIds?: string[]) => void
  /** 关闭错误提示。 */
  onDismissError?: () => void
}

/** 判断键盘事件是否发生在输入框、下拉框或富文本编辑区域内（此时禁用快捷键）。 */
export function isEditableElement(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') return false
  const el = target as HTMLElement
  const tag = (el.tagName ?? '').toUpperCase()
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true
  if (el.isContentEditable) return true
  const contentEditable = typeof el.getAttribute === 'function' ? el.getAttribute('contenteditable') : null
  return contentEditable === '' || contentEditable === 'true'
}

/** 工具栏图标按钮：白瓷次级小按钮（outline），`aria-label` 为动作名，Tooltip 与 `title` 显示带快捷键的说明。 */
function IconAction({ label, hint, icon: Icon, disabled, onClick }: {
  label: string; hint: string; icon: LucideIcon; disabled: boolean; onClick: () => void
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button type="button" variant="outline" size="icon" aria-label={label} title={hint}
          className="h-7 w-7 rounded-[7px] text-muted-foreground hover:text-foreground"
          disabled={disabled} onClick={onClick}>
          <Icon aria-hidden="true" strokeWidth={1.75} />
        </Button>
      </TooltipTrigger>
      <TooltipContent>{hint}</TooltipContent>
    </Tooltip>
  )
}

/**
 * 邮件列表与阅读器顶部的批量整理操作栏：
 * 支持全选/取消全选、标已读/未读、星标/取消星标、归档、移入废纸篓、
 * 移动到指定文件夹、废纸篓/垃圾箱下永久删除二次确认，以及键盘快捷键（e / # / r / s）。
 */
export function ActionToolbar({
  messages,
  selectedIds,
  activeMessageId = null,
  folderRole,
  folders = [],
  accounts = [],
  disabled = false,
  errorMessage = null,
  onToggleSelectAll,
  onAction,
  onDismissError,
}: ActionToolbarProps) {
  const [confirmPermanentDelete, setConfirmPermanentDelete] = useState(false)
  const { reduced } = usePorcelainMotion()

  const visibleIds = messages.map((m) => m.id)
  const selectedSet = new Set(selectedIds)
  const allSelected = visibleIds.length > 0 && visibleIds.every((id) => selectedSet.has(id))

  // 目标邮件集合：优先使用多选勾选的邮件，否则回退到当前打开阅读的邮件
  const effectiveIds =
    selectedIds.length > 0
      ? selectedIds
      : activeMessageId
        ? [activeMessageId]
        : []
  const hasTargets = effectiveIds.length > 0

  const targetMessages = messages.filter((m) => effectiveIds.includes(m.id))
  const hasUnreadTarget = targetMessages.length === 0 || targetMessages.some((m) => !m.is_read)
  const hasUnstarredTarget = targetMessages.length === 0 || targetMessages.some((m) => !m.is_starred)

  const canPermanentDelete = folderRole === 'trash' || folderRole === 'junk'

  useEffect(() => {
    setConfirmPermanentDelete((prev) => (prev ? false : prev))
  }, [folderRole, selectedIds.length, activeMessageId])

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return
      if (isEditableElement(event.target)) return
      if (!hasTargets || disabled) return

      const key = event.key
      if (key === 'e' || key === 'E') {
        event.preventDefault()
        onAction('archive', undefined, effectiveIds)
      } else if (key === '#') {
        event.preventDefault()
        onAction('trash', undefined, effectiveIds)
      } else if (key === 'r' || key === 'R') {
        event.preventDefault()
        onAction(hasUnreadTarget ? 'mark_read' : 'mark_unread', undefined, effectiveIds)
      } else if (key === 's' || key === 'S') {
        event.preventDefault()
        onAction(hasUnstarredTarget ? 'star' : 'unstar', undefined, effectiveIds)
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  })

  function trigger(action: BatchActionType, targetFolderId?: string) {
    if (!hasTargets || disabled) return
    onAction(action, targetFolderId, effectiveIds)
  }

  function handleMoveSelect(folderId: string) {
    if (!folderId || !hasTargets || disabled) return
    onAction('move', folderId, effectiveIds)
  }

  const targetAccountIds = Array.from(new Set(targetMessages.map((m) => m.account_id)))
  const isCrossAccount = targetAccountIds.length > 1
  const moveAccountId = targetAccountIds.length === 1 ? targetAccountIds[0] : null
  const moveAccountEmail = moveAccountId
    ? (accounts.find((a) => a.id === moveAccountId)?.email_address ?? moveAccountId)
    : ''
  const dedupedMoveFolders = moveAccountId
    ? folders.filter((f) => f.account_id === moveAccountId).reduce<Array<{ folder: Folder; label: string }>>((acc, f) => {
        const label = folderLabel(f)
        if (!acc.some((item) => item.label === label)) acc.push({ folder: f, label })
        return acc
      }, [])
    : []

  const blocked = !hasTargets || disabled
  const actions: Array<[BatchActionType, string, LucideIcon]> = [
    ['mark_read', 'markRead', MailCheck],
    ['mark_unread', 'markUnread', MailOpen],
    ['star', 'star', Star],
    ['unstar', 'unstar', StarOff],
    ['archive', 'archive', Archive],
    ['trash', 'trash', Trash2],
  ]

  return (
    <TooltipProvider delayDuration={300}>
      <div role="toolbar" aria-label={t('mail.toolbar.regionLabel')}
        className="flex flex-col gap-2 px-4 pb-2">
        {/* 暖瓷槽：勾选后批量操作条在槽内平滑显现（只驱动 opacity 与 transform，不动高度）。 */}
        <div className="flex flex-wrap items-center gap-1 rounded-md bg-muted/45 p-1 lg:gap-0.5">
          <Button type="button" variant="outline" size="sm" onClick={onToggleSelectAll}
            className="h-7 rounded-[7px] px-2 text-xs"
            disabled={visibleIds.length === 0 || disabled} aria-pressed={allSelected}>
            {allSelected ? t('mail.toolbar.deselectAll') : t('mail.toolbar.selectAll')}
          </Button>

          <AnimatePresence initial={false}>
            {selectedIds.length > 0 ? (
              <motion.span key="selected-count" data-testid="selected-count"
                initial={{ opacity: 0, y: -2 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -2 }}
                transition={reduced ? { duration: 0.12 } : { duration: 0.18, ease: EASE_OUT_EXPO }}
                className="px-1 text-xs font-medium tabular-nums text-muted-foreground">
                {t('mail.toolbar.selectedCount', { count: selectedIds.length })}
              </motion.span>
            ) : null}
          </AnimatePresence>

          {actions.map(([action, key, icon]) => (
            <IconAction key={action} label={t(`mail.toolbar.${key}`)} hint={t(`mail.toolbar.${key}Title`)}
              icon={icon} disabled={blocked} onClick={() => trigger(action)} />
          ))}

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" variant="outline" size="sm" aria-label={t('mail.toolbar.moveToFolder')}
                disabled={blocked || folders.length === 0}
                className="h-7 gap-1 rounded-[7px] px-2 text-xs font-normal lg:ml-auto">
                <span>{t('mail.toolbar.moveToFolderPlaceholder')}</span>
                <ChevronDown className="h-3.5 w-3.5 opacity-60" aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              {isCrossAccount ? (
                <DropdownMenuItem disabled>{t('mail.actions.moveCrossAccount')}</DropdownMenuItem>
              ) : (
                <>
                  {moveAccountEmail ? <DropdownMenuLabel>{moveAccountEmail}</DropdownMenuLabel> : null}
                  {dedupedMoveFolders.map(({ folder, label }) => (
                    <DropdownMenuItem key={folder.id} onSelect={() => handleMoveSelect(folder.id)}>
                      {label}
                    </DropdownMenuItem>
                  ))}
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>

          {canPermanentDelete ? (
            !confirmPermanentDelete ? (
              <Button type="button" variant="destructive" size="sm" disabled={blocked}
                className="h-7 rounded-[7px]" onClick={() => setConfirmPermanentDelete(true)}>
                {t('mail.toolbar.deletePermanently')}
              </Button>
            ) : (
              <span role="group" aria-label={t('mail.toolbar.deleteConfirmGroup')}
                className="inline-flex items-center gap-1.5 text-xs text-destructive">
                <span>{t('mail.toolbar.deleteConfirmQuestion')}</span>
                <Button type="button" variant="destructive" size="sm" disabled={blocked}
                  onClick={() => {
                    setConfirmPermanentDelete(false)
                    trigger('delete_permanently')
                  }}>
                  {t('mail.toolbar.deleteConfirm')}
                </Button>
                <Button type="button" variant="outline" size="sm" onClick={() => setConfirmPermanentDelete(false)}>
                  {t('mail.toolbar.cancel')}
                </Button>
              </span>
            )
          ) : null}
        </div>

        {errorMessage ? (
          <Alert variant="destructive" className="flex items-center justify-between gap-2 py-2 text-xs">
            <span>{errorMessage}</span>
            {onDismissError ? (
              <Button type="button" variant="link" size="sm" className="h-auto shrink-0 p-0 text-destructive"
                onClick={onDismissError}>
                {t('mail.toolbar.dismissError')}
              </Button>
            ) : null}
          </Alert>
        ) : null}
      </div>
    </TooltipProvider>
  )
}
