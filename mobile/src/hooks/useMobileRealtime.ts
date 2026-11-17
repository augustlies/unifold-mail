/**
 * 归一（Unifold）安卓前台实时订阅（SSE）。
 *
 * App 在前台时订阅 `GET /api/v1/events`：邮件/审批事件到达就失效对应的 React Query 缓存，
 * 列表与角标立刻重拉；新的 `approval.pending` 额外弹一条带「查看」的页内 Snackbar。
 * App 退到后台立即断开 SSE（省电、省连接），回到前台重新订阅并补拉一次缓存；后台兜底由
 * `notifications/mobileNotifications.ts` 的定时任务负责。本文件不打日志、不落任何凭据。
 */
import { useEffect, useRef } from 'react';
import { AppState, Linking, type AppStateStatus } from 'react-native';
import type { QueryClient } from '@tanstack/react-query';
import type { ApprovalListItem, EventFrame, EventSubscription, MessageSummary, ParsedEvent, UnifoldClient } from '@unifold/shared';

import { showSnackbar, type SnackbarOptions } from '../components/SnackbarHost';
import { t } from '../i18n/mobileI18n';

export const SUMMARY_LIMIT = 80;

/** 通知/Snackbar 只放摘要：标题与正文都不含邮件正文、验证码或令牌。 */
export interface MobileNotificationText { title: string; body: string; }

export function approvalDeepLink(approvalId: string): string {
  return `unifold://approvals?approvalId=${encodeURIComponent(approvalId)}`;
}

export function threadDeepLink(threadId: string): string {
  return `unifold://thread/${encodeURIComponent(threadId)}`;
}

/** 主题先脱敏：4–8 位连续数字、或 code/验证码 后的字母数字串 → ••••。 */
export function redactOtp(text: string | null | undefined): string {
  return (text ?? '')
    .replace(/((?:code|验证码|校验码)(?:\s+(?:is|为|是))?\s*[:：]?\s*)([A-Za-z0-9-]{4,12})/gi, '$1••••')
    .replace(/\d+/g, (run) => (run.length >= 4 && run.length <= 8 ? '••••' : run));
}

export function summarize(text: string | null | undefined, limit = SUMMARY_LIMIT): string {
  const clean = (text ?? '').replace(/\s+/g, ' ').trim();
  return clean.length > limit ? `${clean.slice(0, limit - 1)}…` : clean;
}

export function approvalNotificationText(approval: ApprovalListItem): MobileNotificationText {
  const email = summarize(approval.from_account?.email_address);
  const subject = summarize(redactOtp(approval.subject)) || t('mobile.notifications.noSubject');
  return { title: t('mobile.notifications.approvalTitle'), body: summarize(email ? `${email} · ${subject}` : subject) };
}

export function mailNotificationText(message: MessageSummary): MobileNotificationText {
  const sender = summarize(message.from_name) || summarize(message.from_address) || t('mobile.notifications.noSender');
  return { title: sender, body: summarize(redactOtp(message.subject)) || t('mobile.notifications.noSubject') };
}

/** 邮件/账号事件到达后要失效的缓存前缀。 */
export const MESSAGE_REFRESH_KEYS: readonly (readonly string[])[] = [
  ['messages'], ['thread'], ['search'], ['accounts'], ['verification-codes'],
];
/** 审批事件到达后要失效的缓存前缀。 */
export const APPROVAL_REFRESH_KEYS: readonly (readonly string[])[] = [['approvals']];
/** 慢客户端丢帧后的 `resync_required`：全部重读。 */
export const FULL_REFRESH_KEYS: readonly (readonly string[])[] = [
  ...MESSAGE_REFRESH_KEYS, ...APPROVAL_REFRESH_KEYS, ['folders'], ['audit-logs'],
];

/** 前后台状态源（测试可注入假实现）。 */
export interface AppStateSource {
  currentState: string | null | undefined;
  addEventListener: (type: 'change', listener: (state: AppStateStatus) => void) => { remove: () => void };
}

export interface MobileRealtimeDeps {
  client: UnifoldClient | null;
  queryClient: QueryClient;
  /** 关掉订阅（例如登录态未就绪）。 */
  enabled?: boolean;
  /** 订阅工厂，缺省走客户端的 SSE；测试注入假流。 */
  subscribe?: (onEvent: (event: ParsedEvent) => void) => EventSubscription;
  /** Snackbar 展示，缺省用全局队列。 */
  notify?: (options: SnackbarOptions) => void;
  /** 打开深链，缺省 `Linking.openURL`。 */
  openUrl?: (url: string) => unknown;
  /** 前后台状态源，缺省 `AppState`。 */
  appState?: AppStateSource;
}

/** 审批事件负载里的审批单 id（`approval.pending` 的 `data.approval_id`）。 */
function approvalIdOf(frame: EventFrame): string | null {
  const data = frame.data as Record<string, unknown> | undefined;
  const id = data?.approval_id;
  return typeof id === 'string' && id.length > 0 ? id : null;
}

/**
 * 挂载前台 SSE 订阅；组件卸载、登出或 App 退到后台时断开。
 * 事件只做缓存失效与 Snackbar 提示，不在这里改任何业务状态。
 */
export function useMobileRealtime({
  client,
  queryClient,
  enabled = true,
  subscribe,
  notify = showSnackbar,
  openUrl = Linking.openURL,
  appState = AppState,
}: MobileRealtimeDeps): void {
  const seenApprovals = useRef(new Set<string>());

  useEffect(() => {
    if (!client || !enabled) return;
    let subscription: EventSubscription | null = null;
    let stopped = false;

    const invalidate = (keys: readonly (readonly string[])[]) => {
      for (const key of keys) void queryClient.invalidateQueries({ queryKey: key });
    };

    const handle = (event: ParsedEvent) => {
      const frame = event.data;
      switch (frame.type) {
        case 'message.new':
        case 'message.updated':
          invalidate(MESSAGE_REFRESH_KEYS);
          break;
        case 'account.status':
          invalidate([['accounts'], ['folders']]);
          break;
        case 'approval.pending': {
          invalidate(APPROVAL_REFRESH_KEYS);
          const id = approvalIdOf(frame);
          if (id && seenApprovals.current.has(id)) break;
          if (id) seenApprovals.current.add(id);
          notify({
            message: t('mobile.realtime.approvalPending', { count: 1 }),
            actionLabel: t('mobile.realtime.view'),
            onAction: id ? () => void openUrl(approvalDeepLink(id)) : undefined,
          });
          break;
        }
        case 'approval.approved':
        case 'approval.rejected':
        case 'approval.failed':
          invalidate(APPROVAL_REFRESH_KEYS);
          break;
        case 'resync_required':
          invalidate(FULL_REFRESH_KEYS);
          break;
        default:
          break;
      }
    };

    const start = () => {
      if (stopped || subscription) return;
      subscription = (subscribe ?? ((onEvent) => client.subscribeEvents(onEvent)))(handle);
    };
    const stop = () => {
      subscription?.close();
      subscription = null;
    };

    if (appState.currentState === 'active') start();
    const listener = appState.addEventListener('change', (state) => {
      if (state === 'active') {
        start();
        invalidate(MESSAGE_REFRESH_KEYS);
        invalidate(APPROVAL_REFRESH_KEYS);
      } else {
        stop();
      }
    });
    return () => {
      stopped = true;
      listener.remove();
      stop();
    };
  }, [client, queryClient, enabled, subscribe, notify, openUrl, appState]);
}
