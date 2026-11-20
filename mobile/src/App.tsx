/**
 * 归一（Unifold）安卓根组件：手势根 → 安全区 → 数据缓存 → 主题 → 导航。
 *
 * 启动即跑登录状态机的 `checkSession()`（读 SecureStore 并校验会话），由
 * `RootNavigator` 按 `checking | anonymous | totp_required | authenticated` 选画面。
 * `QueryClient` 按会话隔离：默认重试 1 次、30 秒内不重复拉取，移动端没有「窗口聚焦」
 * 事件故关掉 `refetchOnWindowFocus`。登录确认后升级为 `PersistQueryClientProvider`，从
 * AsyncStorage 恢复上一份邮件缓存（白名单见 `offline/queryPersistence.ts`），并把 NetInfo
 * 的在线状态同步给 React Query；登出 / 401 先停持久化再清内存与磁盘。登录后挂前台 SSE
 * 订阅、通知点击监听与后台兜底轮询；登出时注销后台任务并清掉旧账号的通知状态。
 * 本文件不打日志、不落任何凭据。
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client';
import * as Notifications from 'expo-notifications';
import { useEffect, useMemo, useRef } from 'react';
import { Linking, StyleSheet } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { useAuthStore } from './auth/authStore';
import { clearSnackbars, showSnackbar } from './components/SnackbarHost';
import { retireMailActions } from './hooks/mailActions';
import { useMobileRealtime } from './hooks/useMobileRealtime';
import { restoreLocalePreference } from './i18n/localePreferences';
import { t } from './i18n/mobileI18n';
import { RootNavigator } from './navigation/RootNavigator';
import { isNotificationDeepLink, whenNavigationReady } from './navigation/types';
import { activateMailCache, mailCachePersistOptions, purgeLocalMailCache } from './offline/queryPersistence';
import { useNetworkStatus } from './offline/useNetworkStatus';
import {
  currentMobileNotificationPermission, registerMobileBackgroundPoll, registerMobileNotificationChannels,
  requestMobileNotificationPermission, resetMobileNotifications, shouldOfferNotificationPermission,
} from './notifications/mobileNotifications';
import { ThemeProvider } from './theme/ThemeProvider';

function openNotificationUrl(url: string): void {
  void whenNavigationReady().then(() => Linking.openURL(url)).catch(() => undefined);
}

/** 冷启动由通知拉起时，取一次最后一条响应并清掉，避免重复跳转。 */
function initialNotificationUrl(): string | null {
  const response = Notifications.getLastNotificationResponse();
  const url = response?.notification.request.content.data?.url;
  Notifications.clearLastNotificationResponse();
  return isNotificationDeepLink(url) ? url : null;
}

/** 已授权就注册轮询；未决定时只弹一次带「开启」的 Snackbar，用户点了才申请系统权限。 */
async function startMobileNotifications(): Promise<void> {
  try {
    await registerMobileNotificationChannels();
    const permission = await currentMobileNotificationPermission();
    if (permission === 'granted') {
      await registerMobileBackgroundPoll();
      return;
    }
    if (permission !== 'undetermined' || !(await shouldOfferNotificationPermission())) return;
    showSnackbar({
      message: t('mobile.notifications.permissionMessage'),
      actionLabel: t('mobile.notifications.permissionAction'),
      onAction: () => {
        void requestMobileNotificationPermission()
          .then((granted) => {
            const key = granted ? 'mobile.notifications.permissionGranted' : 'mobile.notifications.permissionDenied';
            showSnackbar({ message: t(key) });
          })
          .catch(() => showSnackbar({ message: t('mobile.notifications.permissionDenied') }));
      },
    });
  } catch {
    // 通知不可用（旧系统 / 缺原生模块）不影响主流程，前台 SSE 照常工作。
  }
}

export function App() {
  const checkSession = useAuthStore((state) => state.checkSession);
  const phase = useAuthStore((state) => state.phase);
  const client = useAuthStore((state) => state.client);
  const serverUrl = useAuthStore((state) => state.serverUrl);
  const username = useAuthStore((state) => state.username);

  const sessionClient = phase === 'authenticated' ? client : null;

  // 网络状态同步给 React Query：断网暂停请求，恢复后自动静默刷新活跃查询。
  useNetworkStatus();

  const queryClient = useMemo(
    () =>
      new QueryClient({
        defaultOptions: { queries: { retry: 1, staleTime: 30_000, refetchOnWindowFocus: false } },
      }),
    [sessionClient, serverUrl, username],
  );

  // 磁盘缓存只在登录确认后才恢复：未登录时退回普通 Provider，绝不读上一个账号的缓存。
  const scope = useMemo(
    () => (phase === 'authenticated' && serverUrl && username ? { serverUrl, username } : null),
    [phase, serverUrl, username],
  );
  const cache = useMemo(() => (scope ? activateMailCache(scope) : null), [scope, sessionClient]);
  const persistOptions = useMemo(() => (cache ? mailCachePersistOptions(cache) : null), [cache]);

  useMobileRealtime({ client, queryClient, enabled: phase === 'authenticated' });

  useEffect(() => {
    if (phase !== 'authenticated') return;
    void startMobileNotifications();
    const stopListening = Notifications.addNotificationResponseReceivedListener((response) => {
      const url = response.notification.request.content.data?.url;
      if (isNotificationDeepLink(url)) openNotificationUrl(url);
    });
    const initial = initialNotificationUrl();
    if (initial) openNotificationUrl(initial);
    return () => stopListening.remove();
  }, [phase]);

  const queryClientRef = useRef(queryClient);
  queryClientRef.current = queryClient;
  useEffect(() => {
    const syncLocale = (state: ReturnType<typeof useAuthStore.getState>) => {
      if (state.phase === 'authenticated') restoreLocalePreference(state.client, state);
      else restoreLocalePreference(null);
    };
    const unsubscribe = useAuthStore.subscribe((state, previous) => {
      if (state.phase === previous.phase && state.client === previous.client
        && state.username === previous.username && state.serverUrl === previous.serverUrl) return;
      if (previous.phase === 'authenticated') {
        retireMailActions(queryClientRef.current);
        clearSnackbars();
        void resetMobileNotifications();
        void purgeLocalMailCache(queryClientRef.current).catch(() => {});
      }
      syncLocale(state);
    });
    syncLocale(useAuthStore.getState());
    if (useAuthStore.getState().phase === 'checking') void checkSession();
    return () => { unsubscribe(); restoreLocalePreference(null); };
  }, [checkSession]);

  return (
    <GestureHandlerRootView style={styles.root}>
      <SafeAreaProvider>
        <ThemeProvider>
          {persistOptions ? (
            <PersistQueryClientProvider key={cache?.scopeId} client={queryClient} persistOptions={persistOptions}>
              <RootNavigator />
            </PersistQueryClientProvider>
          ) : (
            <QueryClientProvider client={queryClient}><RootNavigator /></QueryClientProvider>
          )}
        </ThemeProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
});
