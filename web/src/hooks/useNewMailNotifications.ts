import type { AccountList, ParsedEvent, UnifoldClient } from '@unifold/shared'
import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState } from 'react'
import { t } from '../appI18n'
import { showSystemNotification, type SystemNotificationInput } from '../pwa/registerServiceWorker'

/** 浏览器通知权限；不支持 Notification 的环境记为 'unsupported'。 */
export type NotificationPermissionState = NotificationPermission | 'unsupported'

export interface NewMailNotifications {
  permission: NotificationPermissionState
  /** 由用户点击触发：请求通知权限并更新 permission。 */
  requestPermission: () => Promise<void>
}

function currentPermission(): NotificationPermissionState {
  return typeof Notification === 'undefined' ? 'unsupported' : Notification.permission
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

/** 从已缓存的邮箱列表里找事件所属邮箱地址；正文只放地址，不放邮件内容。 */
function accountAddress(queryClient: QueryClient, accountId: string | undefined): string {
  if (!accountId) return ''
  const list = queryClient.getQueryData<AccountList>(['accounts'])
  return list?.accounts.find((a) => a.id === accountId)?.email_address ?? ''
}

/** 把一条 SSE 事件转成系统通知；不需要提醒的事件返回 null。 */
function toNotification(queryClient: QueryClient, event: ParsedEvent): SystemNotificationInput | null {
  const frame = event.data
  const type = frame.type ?? event.type
  const data = frame.data ?? {}
  if (type === 'message.new' && data.source === 'idle') {
    const url = frame.thread_id ? `/?view=inbox&thread=${encodeURIComponent(frame.thread_id)}` : '/?view=inbox'
    const key = frame.thread_id || frame.message_id || `${frame.account_id ?? ''}:${frame.at}`
    return {
      title: t('pwa.newMailTitle'),
      // 只放邮箱地址；缓存里找不到时正文留空，不用通用文案。
      body: accountAddress(queryClient, frame.account_id),
      url,
      tag: `mail:${key}`,
    }
  }
  if (type === 'approval.pending') {
    const approvalId = text(data.approval_id)
    const key = approvalId || frame.at
    return {
      title: t('pwa.approvalTitle'),
      // 只放主题或发件地址；两者都缺时正文留空，不用通用文案。
      body: text(data.subject) || text(data.from_address),
      url: approvalId ? `/?view=approvals&approval=${encodeURIComponent(approvalId)}` : '/?view=approvals',
      tag: `approval:${key}`,
    }
  }
  return null
}

/**
 * 页面在后台（document.visibilityState === 'hidden'）时，把 IDLE 收到的新邮件与
 * AI 发信待确认事件转成系统通知；同一 tag 只弹一次，卸载（或 enabled 变 false）时关闭订阅。
 */
export function useNewMailNotifications(client: UnifoldClient, enabled = true): NewMailNotifications {
  const queryClient = useQueryClient()
  const [permission, setPermission] = useState<NotificationPermissionState>(currentPermission)
  const shown = useRef(new Set<string>())

  useEffect(() => {
    if (!enabled || typeof client.subscribeEvents !== 'function') return undefined
    const subscription = client.subscribeEvents((event) => {
      if (typeof document === 'undefined' || document.visibilityState !== 'hidden') return
      const note = toNotification(queryClient, event)
      if (!note || !note.tag || shown.current.has(note.tag)) return
      shown.current.add(note.tag)
      void showSystemNotification(note)
    })
    return () => subscription.close()
  }, [client, enabled, queryClient])

  const requestPermission = useCallback(async () => {
    if (typeof Notification === 'undefined') return
    try {
      setPermission(await Notification.requestPermission())
    } catch {
      setPermission(currentPermission())
    }
  }, [])

  return { permission, requestPermission }
}
