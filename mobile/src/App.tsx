/**
 * 归一（Unifold）安卓根组件：手势根 → 安全区 → 数据缓存 → 主题 → 导航。
 *
 * 启动即跑登录状态机的 `checkSession()`（读 SecureStore 并校验会话），由
 * `RootNavigator` 按 `checking | anonymous | totp_required | authenticated` 选画面。
 * `QueryClient` 只建一次：默认重试 1 次、30 秒内不重复拉取，移动端没有「窗口聚焦」
 * 事件故关掉 `refetchOnWindowFocus`。本文件不打日志、不落任何凭据。
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useEffect, useMemo } from 'react';
import { StyleSheet } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { useAuthStore } from './auth/authStore';
import { RootNavigator } from './navigation/RootNavigator';
import { ThemeProvider } from './theme/ThemeProvider';

export function App() {
  const checkSession = useAuthStore((state) => state.checkSession);

  useEffect(() => {
    void checkSession();
  }, [checkSession]);

  const queryClient = useMemo(
    () =>
      new QueryClient({
        defaultOptions: { queries: { retry: 1, staleTime: 30_000, refetchOnWindowFocus: false } },
      }),
    [],
  );

  return (
    <GestureHandlerRootView style={styles.root}>
      <SafeAreaProvider>
        <QueryClientProvider client={queryClient}>
          <ThemeProvider>
            <RootNavigator />
          </ThemeProvider>
        </QueryClientProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
});
