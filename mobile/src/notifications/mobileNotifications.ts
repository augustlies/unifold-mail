// 归一安卓本地通知与后台兜底轮询：前台 SSE 秒级刷新，退后台约 15 分钟拉一次，权限不冷启动突袭。
import { fetch as expoFetch } from 'expo/fetch';
import * as BackgroundFetch from 'expo-background-fetch';
import * as Notifications from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import * as TaskManager from 'expo-task-manager';
import { Platform } from 'react-native';
import { UnifoldApiError, UnifoldClient, type ApprovalListItem, type MessageSummary } from '@unifold/shared';

import { loadStoredSession, saveStoredSession, type StoredSession } from '../auth/secureSession';
import {
  approvalDeepLink, approvalNotificationText, mailNotificationText, threadDeepLink,
  type MobileNotificationText,
} from '../hooks/useMobileRealtime';
import { t } from '../i18n/mobileI18n';

export const BACKGROUND_POLL_TASK = 'unifold-background-poll';
export const BACKGROUND_POLL_MINIMUM_INTERVAL_SECONDS = 15 * 60;
export const NOTIFICATION_ACCENT = '#1B3B8B';
export const APPROVALS_CHANNEL_ID = 'approvals_urgent';
export const MAIL_CHANNEL_ID = 'mail_new';
const SEEN_STORAGE_KEY = 'unifold.notified.v1';
const PROMPT_STORAGE_KEY = 'unifold.notifications.prompted.v1';
const SEEN_LIMIT = 40;
const MAX_NOTIFICATIONS_PER_POLL = 3;

export type MobileNotificationPermission = 'granted' | 'undetermined' | 'denied';
export type BackgroundPollResult = 'new' | 'none' | 'baseline' | 'failed' | 'unauthenticated';

export interface MobileNotificationContent extends MobileNotificationText { channelId: string; url: string; }

interface SeenIds { approvals: string[]; messages: string[]; }

type SeenStore = Record<string, SeenIds>;

type PollClient = Pick<UnifoldClient, 'listApprovals' | 'listMessages'>;

function accountKey(session: StoredSession): string {
  return `${session.serverUrl}|${session.username}`;
}

function sameAccount(a: StoredSession, b: StoredSession): boolean {
  return a.serverUrl === b.serverUrl && a.username === b.username;
}

function approvalContent(approval: ApprovalListItem): MobileNotificationContent {
  return { ...approvalNotificationText(approval), channelId: APPROVALS_CHANNEL_ID, url: approvalDeepLink(approval.id) };
}

function mailContent(message: MessageSummary): MobileNotificationContent {
  return { ...mailNotificationText(message), channelId: MAIL_CHANNEL_ID, url: threadDeepLink(message.thread_id) };
}

export async function registerMobileNotificationChannels(): Promise<void> {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync(APPROVALS_CHANNEL_ID, {
    name: t('mobile.notifications.channelApprovals'),
    description: t('mobile.notifications.channelApprovalsDescription'),
    importance: Notifications.AndroidImportance.HIGH,
    lightColor: NOTIFICATION_ACCENT,
    vibrationPattern: [0, 200, 120, 200],
    sound: 'default',
    enableVibrate: true,
    showBadge: true,
  });
  await Notifications.setNotificationChannelAsync(MAIL_CHANNEL_ID, {
    name: t('mobile.notifications.channelMail'),
    description: t('mobile.notifications.channelMailDescription'),
    importance: Notifications.AndroidImportance.DEFAULT,
    lightColor: NOTIFICATION_ACCENT,
    sound: 'default',
    showBadge: true,
  });
}

export async function currentMobileNotificationPermission(): Promise<MobileNotificationPermission> {
  const status = await Notifications.getPermissionsAsync();
  if (status.granted) return 'granted';
  return status.canAskAgain ? 'undetermined' : 'denied';
}

export async function requestMobileNotificationPermission(): Promise<boolean> {
  const status = await Notifications.requestPermissionsAsync();
  if (!status.granted) return false;
  await registerMobileNotificationChannels();
  await registerMobileBackgroundPoll();
  return true;
}

export async function shouldOfferNotificationPermission(): Promise<boolean> {
  try {
    if ((await SecureStore.getItemAsync(PROMPT_STORAGE_KEY)) === '1') return false;
    await SecureStore.setItemAsync(PROMPT_STORAGE_KEY, '1');
  } catch {
    return false;
  }
  return (await currentMobileNotificationPermission()) === 'undetermined';
}

export async function registerMobileBackgroundPoll(): Promise<void> {
  if (Platform.OS !== 'android') return;
  try {
    if ((await BackgroundFetch.getStatusAsync()) !== BackgroundFetch.BackgroundFetchStatus.Available) return;
    if (await TaskManager.isTaskRegisteredAsync(BACKGROUND_POLL_TASK)) return;
    await BackgroundFetch.registerTaskAsync(BACKGROUND_POLL_TASK, {
      minimumInterval: BACKGROUND_POLL_MINIMUM_INTERVAL_SECONDS,
      stopOnTerminate: false,
      startOnBoot: true,
    });
  } catch {
    // 后台调度不可用：下次前台启动再试。
  }
}

export async function unregisterMobileBackgroundPoll(): Promise<void> {
  try {
    if (await TaskManager.isTaskRegisteredAsync(BACKGROUND_POLL_TASK)) {
      await BackgroundFetch.unregisterTaskAsync(BACKGROUND_POLL_TASK);
    }
  } catch {
    // 忽略。
  }
}

export async function resetMobileNotifications(): Promise<void> {
  await Promise.allSettled([
    unregisterMobileBackgroundPoll(),
    SecureStore.deleteItemAsync(SEEN_STORAGE_KEY),
    SecureStore.deleteItemAsync(PROMPT_STORAGE_KEY),
    Notifications.dismissAllNotificationsAsync(),
  ]);
}

async function presentNotification(content: MobileNotificationContent): Promise<void> {
  await Notifications.scheduleNotificationAsync({
    content: { title: content.title, body: content.body, data: { url: content.url }, color: NOTIFICATION_ACCENT, sound: 'default' },
    trigger: { channelId: content.channelId },
  });
}

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : [];
}

async function loadSeenStore(): Promise<SeenStore> {
  try {
    const raw = await SecureStore.getItemAsync(SEEN_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const store: SeenStore = {};
    for (const [key, value] of Object.entries(parsed)) {
      const entry = (value ?? {}) as Record<string, unknown>;
      store[key] = { approvals: stringList(entry.approvals), messages: stringList(entry.messages) };
    }
    return store;
  } catch {
    return {};
  }
}

async function loadSeenIds(session: StoredSession): Promise<SeenIds | null> {
  return (await loadSeenStore())[accountKey(session)] ?? null;
}

async function saveSeenIds(session: StoredSession, seen: SeenIds): Promise<void> {
  try {
    const store = await loadSeenStore();
    store[accountKey(session)] = { approvals: seen.approvals.slice(-SEEN_LIMIT), messages: seen.messages.slice(-SEEN_LIMIT) };
    await SecureStore.setItemAsync(SEEN_STORAGE_KEY, JSON.stringify(store));
  } catch {
    // 写不进去就下次再通知一次，宁可重复也不丢提醒。
  }
}

function defaultPollClient(session: StoredSession): PollClient {
  return new UnifoldClient({
    baseUrl: session.serverUrl,
    fetch: expoFetch as unknown as typeof globalThis.fetch,
    token: session.accessToken,
    refreshToken: session.refreshToken,
    // 只有同一账号仍处于登录态时才写回新令牌，避免登出后在途刷新把会话复活。
    onSessionUpdate: (next) => {
      void (async () => {
        try {
          const current = await loadStoredSession();
          if (!current || !sameAccount(current, session) || current.accessToken !== session.accessToken) return;
          await saveStoredSession({ ...current, accessToken: next.accessToken, refreshToken: next.refreshToken });
        } catch {
          // 安全存储不可用：不写回。
        }
      })();
    },
  });
}

export interface BackgroundPollDeps {
  loadSession?: () => Promise<StoredSession | null>;
  createClient?: (session: StoredSession) => PollClient;
  notify?: (content: MobileNotificationContent) => Promise<void>;
}

async function sessionStillActive(deps: BackgroundPollDeps, session: StoredSession): Promise<boolean> {
  const current = await (deps.loadSession ?? loadStoredSession)();
  return current !== null && sameAccount(current, session);
}

export async function runBackgroundPoll(deps: BackgroundPollDeps = {}): Promise<BackgroundPollResult> {
  const session = await (deps.loadSession ?? loadStoredSession)();
  if (!session) return 'unauthenticated';
  const client = (deps.createClient ?? defaultPollClient)(session);
  let approvals: ApprovalListItem[]; let messages: MessageSummary[];
  try {
    const [approvalPage, messagePage] = await Promise.all([
      client.listApprovals({ status: 'pending', limit: 10 }),
      client.listMessages({ unreadOnly: true, limit: 10 }),
    ]);
    approvals = approvalPage.approvals;
    messages = messagePage.messages;
  } catch (cause) {
    if (cause instanceof UnifoldApiError && (cause.status === 401 || cause.status === 403)) return 'unauthenticated';
    return 'failed';
  }
  if (!(await sessionStillActive(deps, session))) return 'unauthenticated';
  const seen = await loadSeenIds(session);
  if (!seen) {
    await saveSeenIds(session, { approvals: approvals.map((item) => item.id), messages: messages.map((item) => item.id) });
    return 'baseline';
  }
  const freshApprovals = approvals.filter((item) => !seen.approvals.includes(item.id));
  const freshMessages = messages.filter((item) => !seen.messages.includes(item.id));
  if (freshApprovals.length === 0 && freshMessages.length === 0) return 'none';
  // 拉取期间用户可能已登出或切号：确认账号仍在线才发通知。
  if (!(await sessionStillActive(deps, session))) return 'unauthenticated';
  const notify = deps.notify ?? presentNotification;
  const notifiedApprovals = freshApprovals.slice(0, MAX_NOTIFICATIONS_PER_POLL), notifiedMessages = freshMessages.slice(0, MAX_NOTIFICATIONS_PER_POLL);
  for (const approval of notifiedApprovals) {
    if (!(await sessionStillActive(deps, session))) return 'unauthenticated';
    await notify(approvalContent(approval));
  }
  for (const message of notifiedMessages) {
    if (!(await sessionStillActive(deps, session))) return 'unauthenticated';
    await notify(mailContent(message));
  }
  if (!(await sessionStillActive(deps, session))) return 'unauthenticated';
  await saveSeenIds(session, {
    approvals: [...seen.approvals, ...notifiedApprovals.map((item) => item.id)],
    messages: [...seen.messages, ...notifiedMessages.map((item) => item.id)],
  });
  return 'new';
}

// 后台任务必须在模块加载时定义；App 进程被系统拉起跑任务时也会执行到这里。
if (!TaskManager.isTaskDefined(BACKGROUND_POLL_TASK)) {
  TaskManager.defineTask(BACKGROUND_POLL_TASK, async () => {
    const result = await runBackgroundPoll();
    if (result === 'new') return BackgroundFetch.BackgroundFetchResult.NewData;
    if (result === 'failed') return BackgroundFetch.BackgroundFetchResult.Failed;
    return BackgroundFetch.BackgroundFetchResult.NoData;
  });
}
