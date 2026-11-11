import type { BatchActionType, Folder, MessageSummary } from '@unifold/shared'
import { useEffect, useState } from 'react'
import { t } from '../appI18n'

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

const btnClass =
  'rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50'

const dangerBtnClass =
  'rounded-lg border border-red-300 bg-red-50 px-2.5 py-1 text-xs font-medium text-red-700 transition hover:bg-red-100 disabled:cursor-not-allowed disabled:opacity-50'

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
  disabled = false,
  errorMessage = null,
  onToggleSelectAll,
  onAction,
  onDismissError,
}: ActionToolbarProps) {
  const [confirmPermanentDelete, setConfirmPermanentDelete] = useState(false)
  const [moveTargetId, setMoveTargetId] = useState('')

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
    setMoveTargetId('')
    if (!folderId || !hasTargets || disabled) return
    onAction('move', folderId, effectiveIds)
  }

  return (
    <div
      role="toolbar"
      aria-label={t('mail.toolbar.regionLabel')}
      className="flex flex-col gap-2 rounded-xl border border-slate-200 bg-white p-2 shadow-sm"
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={onToggleSelectAll}
          disabled={visibleIds.length === 0 || disabled}
          aria-pressed={allSelected}
          className={btnClass}
        >
          {allSelected ? t('mail.toolbar.deselectAll') : t('mail.toolbar.selectAll')}
        </button>

        {selectedIds.length > 0 ? (
          <span data-testid="selected-count" className="px-1 text-xs font-medium text-indigo-700">
            {t('mail.toolbar.selectedCount', { count: selectedIds.length })}
          </span>
        ) : null}

        <button
          type="button"
          disabled={!hasTargets || disabled}
          onClick={() => trigger('mark_read')}
          title={t('mail.toolbar.markReadTitle')}
          className={btnClass}
        >
          {t('mail.toolbar.markRead')}
        </button>

        <button
          type="button"
          disabled={!hasTargets || disabled}
          onClick={() => trigger('mark_unread')}
          title={t('mail.toolbar.markUnreadTitle')}
          className={btnClass}
        >
          {t('mail.toolbar.markUnread')}
        </button>

        <button
          type="button"
          disabled={!hasTargets || disabled}
          onClick={() => trigger('star')}
          title={t('mail.toolbar.starTitle')}
          className={btnClass}
        >
          {t('mail.toolbar.star')}
        </button>

        <button
          type="button"
          disabled={!hasTargets || disabled}
          onClick={() => trigger('unstar')}
          title={t('mail.toolbar.unstarTitle')}
          className={btnClass}
        >
          {t('mail.toolbar.unstar')}
        </button>

        <button
          type="button"
          disabled={!hasTargets || disabled}
          onClick={() => trigger('archive')}
          title={t('mail.toolbar.archiveTitle')}
          className={btnClass}
        >
          {t('mail.toolbar.archive')}
        </button>

        <button
          type="button"
          disabled={!hasTargets || disabled}
          onClick={() => trigger('trash')}
          title={t('mail.toolbar.trashTitle')}
          className={btnClass}
        >
          {t('mail.toolbar.trash')}
        </button>

        <label className="inline-flex items-center gap-1 text-xs text-slate-600">
          <span className="sr-only">{t('mail.toolbar.moveToFolder')}</span>
          <select
            aria-label={t('mail.toolbar.moveToFolder')}
            value={moveTargetId}
            disabled={!hasTargets || disabled || folders.length === 0}
            onChange={(event) => handleMoveSelect(event.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs text-slate-700 focus:border-indigo-500 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
          >
            <option value="">{t('mail.toolbar.moveToFolderPlaceholder')}</option>
            {folders.map((folder) => (
              <option key={folder.id} value={folder.id}>
                {folder.display_name || folder.remote_name}
              </option>
            ))}
          </select>
        </label>

        {canPermanentDelete ? (
          !confirmPermanentDelete ? (
            <button
              type="button"
              disabled={!hasTargets || disabled}
              onClick={() => setConfirmPermanentDelete(true)}
              className={dangerBtnClass}
            >
              {t('mail.toolbar.deletePermanently')}
            </button>
          ) : (
            <span
              role="group"
              aria-label={t('mail.toolbar.deleteConfirmGroup')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-2 py-0.5 text-xs text-red-700"
            >
              <span>{t('mail.toolbar.deleteConfirmQuestion')}</span>
              <button
                type="button"
                disabled={!hasTargets || disabled}
                onClick={() => {
                  setConfirmPermanentDelete(false)
                  trigger('delete_permanently')
                }}
                className="rounded bg-red-600 px-2 py-0.5 text-xs font-semibold text-white hover:bg-red-500"
              >
                {t('mail.toolbar.deleteConfirm')}
              </button>
              <button
                type="button"
                onClick={() => setConfirmPermanentDelete(false)}
                className="rounded border border-slate-300 bg-white px-2 py-0.5 text-xs text-slate-600 hover:bg-slate-50"
              >
                {t('mail.toolbar.cancel')}
              </button>
            </span>
          )
        ) : null}
      </div>

      {errorMessage ? (
        <div
          role="alert"
          className="flex items-center justify-between gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs text-red-700"
        >
          <span>{errorMessage}</span>
          {onDismissError ? (
            <button
              type="button"
              onClick={onDismissError}
              className="shrink-0 font-medium text-red-800 underline hover:no-underline"
            >
              {t('mail.toolbar.dismissError')}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
