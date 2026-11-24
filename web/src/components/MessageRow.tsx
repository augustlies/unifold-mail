import type { Account, MessageSummary } from '@unifold/shared'
import { Paperclip, Star } from 'lucide-react'
import { useEffect, useRef, type KeyboardEvent, type MouseEvent, type TouchEvent } from 'react'
import { t } from '../appI18n'
import { PREFETCH_HOVER_DELAY_MS } from '../lib/threadPrefetch'
import { cn } from '../lib/utils'
import { isContextMenuAllowed } from './MessageContextMenu'
import { accountDotColor } from './Sidebar'
import { Badge } from './ui/badge'
import { Checkbox } from './ui/checkbox'

const CATEGORY_LABEL_KEYS: Record<string, string> = {
  important: 'mail.smart.important', promo: 'mail.smart.promo', billing: 'mail.smart.billing',
  otp: 'mail.smart.otp', other: 'mail.smart.other',
}

const ROLE_LABEL_KEYS: Record<string, string> = {
  inbox: 'mail.list.roleInbox', sent: 'mail.list.roleSent', drafts: 'mail.list.roleDrafts',
  trash: 'mail.list.roleTrash', junk: 'mail.list.roleJunk', archive: 'mail.list.roleArchive',
  all: 'mail.list.roleAll', important: 'mail.list.roleImportant', starred: 'mail.list.roleStarred',
  custom: 'mail.list.roleCustom',
}

/** 后端时间戳可能是秒或毫秒（`UnixMilli`），统一归一化为毫秒。 */
export function toEpochMs(value: number): number {
  return value > 1e11 ? value : value * 1000
}

/** 相对时间：刚刚 / N 分钟前 / N 小时前 / N 天前 / 日期。 */
export function relativeTime(epochMsOrSeconds: number, now: number = Date.now()): string {
  if (!epochMsOrSeconds) return ''
  const ms = toEpochMs(epochMsOrSeconds)
  const diff = Math.max(0, Math.floor((now - ms) / 1000))
  if (diff < 60) return t('mail.list.justNow')
  if (diff < 3600) return t('mail.list.minutesAgo', { count: Math.floor(diff / 60) })
  if (diff < 86_400) return t('mail.list.hoursAgo', { count: Math.floor(diff / 3600) })
  if (diff < 7 * 86_400) return t('mail.list.daysAgo', { count: Math.floor(diff / 86_400) })
  const date = new Date(ms)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

export function roleLabel(role: string): string {
  const key = ROLE_LABEL_KEYS[role]
  return key ? t(key) : role
}

export function senderName(message: MessageSummary): string {
  return message.from_name || message.from_address || t('mail.list.unknownSender')
}

function categoryLabel(message: MessageSummary): string {
  const key = CATEGORY_LABEL_KEYS[message.ai_category ?? '']
  return key ? t(key) : ''
}

/**
 * 去重后的邮件可能同时出现在多个邮箱/文件夹，用颜色胶囊逐条标出（邮箱颜色点保留）。
 * 多邮箱会话（如 GitHub [30]）的标签会挤爆行宽：容器 `min-w-0` 允许收缩，胶囊内文字 `truncate`
 * 单行截断，完整内容放 `title`（手机端仍 `flex-wrap` 换行，换行后也不越出卡片右边界）。
 */
function LocationPills({ message, accounts }: { message: MessageSummary; accounts: Account[] }) {
  const locations = message.locations ?? []
  if (locations.length === 0) return null
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-1 lg:flex-nowrap lg:justify-end lg:gap-2">
      {locations.map((location) => {
        const account = accounts.find((item) => item.id === location.account_id)
        const label = account?.display_name || account?.email_address || location.account_id
        const text = `${label} · ${roleLabel(location.folder_role)}`
        return (
          <span key={`${location.account_id}:${location.folder_id}`} data-testid="location-pill" title={text}
            className="inline-flex min-w-0 max-w-full items-center gap-1 rounded-sm bg-muted px-1.5 py-0.5 text-[11px] leading-4 text-muted-foreground">
            <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full lg:h-[5px] lg:w-[5px]"
              style={{ backgroundColor: accountDotColor(location.account_id) }} />
            <span className="min-w-0 truncate">{text}</span>
          </span>
        )
      })}
    </span>
  )
}

export interface MessageRowProps {
  message: MessageSummary
  accounts: Account[]
  active: boolean
  selected?: boolean
  selectionActive?: boolean
  onSelect: () => void
  onPrefetch?: () => void
  onToggleSelect?: () => void
  onOpenContextMenu: (message: MessageSummary, point: { x: number; y: number }) => void
}

/**
 * 列表行：普通行安静平铺 + 暖灰细底线；`active` 时抬升为凸起白瓷瓷砖（14px 圆角 + 釉面厚边阴影 + 1.5px 轻浮起）。
 * 性能红线：行内严禁 `backdrop-filter`，浮起只驱动 `transform` 与 `box-shadow`，不改行高与间距。
 */
export function MessageRow({
  message, accounts, active, selected = false, selectionActive = false, onSelect, onPrefetch, onToggleSelect, onOpenContextMenu,
}: MessageRowProps) {
  const threadCount = message.thread_count ?? 0
  const unread = !message.is_read
  const category = categoryLabel(message)
  const touchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const hoverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const touchOriginRef = useRef<{ x: number; y: number } | null>(null)
  const longPressedRef = useRef(false)

  const clearTouchTimer = () => {
    if (touchTimerRef.current !== null) {
      clearTimeout(touchTimerRef.current)
      touchTimerRef.current = null
    }
  }

  const clearHoverTimer = () => {
    if (hoverTimerRef.current !== null) {
      clearTimeout(hoverTimerRef.current)
      hoverTimerRef.current = null
    }
  }

  useEffect(() => () => { clearTouchTimer(); clearHoverTimer() }, [])

  const handlePointerEnter = () => {
    if (!onPrefetch) return
    clearHoverTimer()
    hoverTimerRef.current = setTimeout(() => {
      hoverTimerRef.current = null
      onPrefetch()
    }, PREFETCH_HOVER_DELAY_MS)
  }

  const handleContextMenu = (event: MouseEvent<HTMLButtonElement>) => {
    if (!isContextMenuAllowed(message)) return
    event.preventDefault()
    onOpenContextMenu(message, { x: event.clientX, y: event.clientY })
  }

  const handleTouchStart = (event: TouchEvent<HTMLButtonElement>) => {
    if (!isContextMenuAllowed(message)) return
    const touch = event.touches[0]
    if (!touch) return
    longPressedRef.current = false
    const origin = { x: touch.clientX, y: touch.clientY }
    touchOriginRef.current = origin
    clearTouchTimer()
    touchTimerRef.current = setTimeout(() => {
      touchTimerRef.current = null
      longPressedRef.current = true
      onOpenContextMenu(message, origin)
    }, 500)
  }

  const handleTouchMove = (event: TouchEvent<HTMLButtonElement>) => {
    const origin = touchOriginRef.current
    const touch = event.touches[0]
    if (!origin || !touch) return
    if (Math.hypot(touch.clientX - origin.x, touch.clientY - origin.y) > 10) {
      clearTouchTimer()
    }
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if ((event.shiftKey && event.key === 'F10') || event.key === 'ContextMenu') {
      if (!isContextMenuAllowed(message)) return
      event.preventDefault()
      const rect = event.currentTarget.getBoundingClientRect()
      onOpenContextMenu(message, { x: rect.left, y: rect.bottom })
    }
  }

  const handleClick = () => {
    if (longPressedRef.current) {
      longPressedRef.current = false
      return
    }
    onSelect()
  }

  return (
    <li className={cn('group/row relative border-b border-border/70 last:border-b-0', active && 'z-10 border-transparent')}>
      {onToggleSelect ? (
        <Checkbox
          checked={selected}
          onCheckedChange={() => onToggleSelect()}
          aria-label={`${senderName(message)} — ${message.subject || t('mail.list.noSubject')}`}
          data-testid="message-select-checkbox"
          className={cn(
            // 勾选框占自己的一格：桌面左移 4px，行内容左内距同步加到 32px，两者留 12px 间距不压字。
            'absolute left-3 top-[13px] z-10 h-4 w-4 bg-card transition-opacity duration-150 focus-visible:opacity-100 group-hover/row:opacity-100 lg:left-1 lg:top-[15px]',
            selected || selectionActive ? 'opacity-100' : 'opacity-0',
          )}
        />
      ) : null}
      <button type="button" onClick={handleClick} onContextMenu={handleContextMenu}
        onPointerEnter={handlePointerEnter} onPointerLeave={clearHoverTimer}
        onFocus={() => onPrefetch?.()}
        onTouchStart={handleTouchStart} onTouchMove={handleTouchMove}
        onTouchEnd={clearTouchTimer} onTouchCancel={clearTouchTimer}
        onKeyDown={handleKeyDown} aria-pressed={active} data-testid="message-row"
        className={cn(
          'relative grid min-h-[72px] w-full grid-cols-[16px_minmax(0,1fr)] gap-x-2 rounded-row px-4 py-2.5 text-left font-sans',
          'transition-[transform,background-color,box-shadow] [transition-duration:var(--duration-lift)] [transition-timing-function:var(--ease-lift)] motion-reduce:translate-y-0 motion-reduce:transition-none',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring lg:block lg:pl-8',
          active
            ? '-translate-y-[1.5px] bg-porcelain-raised shadow-porcelain-raised'
            : selected
              ? 'bg-muted/70'
              : 'hover:bg-muted/70',
        )}>
        <span
          role={unread ? 'img' : undefined}
          aria-hidden={unread ? undefined : true}
          aria-label={unread ? t('mail.list.unreadDot') : undefined}
          title={unread ? t('mail.list.unreadDot') : undefined}
          data-testid={unread ? 'unread-dot' : undefined}
          data-dot={unread ? 'unread' : undefined}
          className={cn('mt-[7px] h-1.5 w-1.5 rounded-full lg:absolute lg:left-2.5 lg:top-[19px] lg:mt-0', unread ? 'bg-accent' : 'bg-transparent')} />
        <span className="min-w-0 lg:block">
          <span className="flex items-center justify-between gap-2">
            <span className="flex min-w-0 items-center gap-1.5">
              <span className={cn('truncate text-[13.5px] leading-5 lg:text-[14px]',
                unread ? 'font-bold text-foreground' : active ? 'font-semibold text-foreground' : 'font-medium text-muted-foreground lg:text-foreground')}>
                {senderName(message)}
              </span>
              {threadCount > 1 ? (
                <Badge variant="secondary" className="shrink-0 rounded-sm px-1 py-0 text-[11px] font-medium tabular-nums lg:bg-transparent lg:px-0 lg:text-muted-foreground">
                  [{threadCount}]
                </Badge>
              ) : null}
              {message.has_attachments ? (
                <span title={t('mail.list.hasAttachments')} aria-label={t('mail.list.hasAttachments')}
                  role="img" className="shrink-0 text-muted-foreground">
                  <Paperclip aria-hidden="true" className="h-3.5 w-3.5 lg:h-3 lg:w-3" strokeWidth={1.75} />
                </span>
              ) : null}
              {message.is_starred ? (
                <Star aria-hidden="true" data-testid="starred-mark"
                  className="h-3 w-3 shrink-0 fill-warning-dot text-warning-dot" strokeWidth={1.5} />
              ) : null}
            </span>
            <span className={cn('whitespace-nowrap text-right text-xs leading-4 tabular-nums lg:text-[11.5px]', unread ? 'font-medium text-foreground lg:font-semibold' : 'text-muted-foreground')}>
              {relativeTime(message.received_at || message.sent_at)}
            </span>
          </span>
          <span className={cn('mt-px block truncate text-[13.5px] leading-5 lg:mt-[5px] lg:text-[14px] lg:leading-[1.45]', unread ? 'font-bold text-foreground' : active ? 'font-semibold text-foreground' : 'text-foreground/90 lg:text-muted-foreground')}>
            {message.subject || t('mail.list.noSubject')}
          </span>
          <span className="mt-px flex items-center justify-between gap-2 lg:mt-[5px]">
            <span className={cn('min-w-0 flex-1 truncate text-[13px] leading-5 text-muted-foreground lg:text-[13px] lg:leading-[1.45]', unread && 'lg:text-foreground/80')}>{message.snippet}</span>
            <span className="flex min-w-0 items-center gap-1.5">
              {category ? (
                <span data-testid="category-badge"
                  className="inline-flex shrink-0 items-center rounded-sm bg-muted px-1.5 py-0.5 text-[11px] leading-4 text-muted-foreground">
                  {category}
                </span>
              ) : null}
              <LocationPills message={message} accounts={accounts} />
            </span>
          </span>
        </span>
      </button>
    </li>
  )
}
