import { m3Shape, m3Spacing, m3Typography } from '../theme/m3Tokens';
/**
 * 归一（Unifold）安卓搜索页（M9-T06）。
 *
 * 无缝对接后端双引擎搜索：1–2 个字的短词走「限定时间窗口的范围扫描」、3 个字及以上走
 * FTS5 trigram 全文索引；界面不区分引擎，只在短词时把「只扫最近 90 天、最多 100 封」的
 * 限制说清楚，免得用户以为邮件丢了。输入防抖 300ms，回车收起键盘（`returnKeyType="search"`）。
 *
 * 页首嵌 `OtpQuickStrip`（近 30 分钟验证码一键复制），下面是「当前邮箱 / 全部邮箱」范围
 * 芯片与「穿透搜索远端服务器」开关（Material `Switch`，整行 ≥48dp 可点，读屏念开关状态）。
 * 结果用虚拟化 `FlatList` 渲染 `MessageRow`，支持游标续页、归档与已读切换（乐观更新、
 * 失败回滚 + Snackbar）。顶栏返回按钮与系统返回手势都退回上一页（原生堆栈 `goBack`）。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Keyboard, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { useInfiniteQuery, useQueryClient, useQuery } from '@tanstack/react-query';
import { ArrowLeft, Info, Search, SearchX, X } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { Account, MessageSummary, UnifoldClient } from '@unifold/shared';

import { applyMailAction } from '../hooks/mailActions';
import { useAuthStore } from '../auth/authStore';
import { MessageRow } from '../components/MessageRow';
import { OtpQuickStrip } from '../components/OtpQuickStrip';
import { showSnackbar } from '../components/SnackbarHost';
import { AppButton, FilterChip, switchPaint } from '../components/ui/Primitives';
import { t } from '../i18n/mobileI18n';
import { useTheme } from '../theme/ThemeProvider';
import { MIN_TOUCH_SIZE, RADIUS, space } from '../theme/tokens';
import { typeScale } from '../theme/typography';
import { useOnlineStatus } from '../offline/useNetworkStatus';

/** 输入防抖间隔（毫秒）：停手这么久才发请求。 */
export const SEARCH_DEBOUNCE_MS = 300;
/** 每页条数（后端上限 100，手机上一页 20 条够滑）。 */
const PAGE_SIZE = 20;

/** 防抖值：`value` 停止变化 `delay` 毫秒后才更新返回值。 */
function useDebouncedValue(value: string, delay: number): string {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}

export interface SearchScreenProps {
  /** 缺省用登录状态机里的客户端（测试与预览可注入）。 */
  client?: UnifoldClient | null;
  /** 从收件箱带进来的当前邮箱；缺省只搜「全部邮箱」。 */
  initialAccountId?: string | null;
  /** 首帧查询词与穿透开关（预览与深链用）。 */
  initialQuery?: string;
  initialRemote?: boolean;
  /** 首屏结果滚到最底（预览截图用；`onContentSizeChange` 后无动画滚到底，只滚一次）。 */
  initialScrollToEnd?: boolean;
  /** 顶栏返回按钮；缺省时按钮仍在（截图与测试），只是不动作。 */
  onBack?: () => void;
  /** 点开搜索结果进入读信页。 */
  onOpenThread?: (threadId: string) => void;
}

/** 搜索主屏。 */
export function SearchScreen({ client: injected, initialAccountId = null, initialQuery = '', initialRemote = false, initialScrollToEnd = false, onBack, onOpenThread }: SearchScreenProps) {
  const { colors, m3Colors } = useTheme();
  const insets = useSafeAreaInsets();
  const storeClient = useAuthStore((state) => state.client);
  const client = injected === undefined ? storeClient : injected;
  const online = useOnlineStatus();

  const [query, setQuery] = useState(initialQuery);
  const [accountId, setAccountId] = useState<string | null>(initialAccountId);
  useEffect(() => { setAccountId(initialAccountId); }, [initialAccountId]);
  const [remote, setRemote] = useState(initialRemote);
  const cache = useQueryClient();
  const debounced = useDebouncedValue(query.trim(), SEARCH_DEBOUNCE_MS);
  const runes = Array.from(debounced).length;
  const shortQuery = runes > 0 && runes < 3;

  const accountsQuery = useQuery({
    queryKey: ['accounts'],
    queryFn: async (): Promise<Account[]> => (client ? (await client.listAccounts()).accounts : []),
    enabled: client !== null,
  });
  const accounts = accountsQuery.data ?? [];
  const entryAccount = accounts.find((account) => account.id === initialAccountId);

  const resultsQuery = useInfiniteQuery({
    queryKey: ['search', debounced, accountId, remote],
    initialPageParam: '',
    queryFn: ({ pageParam }) => {
      if (!client) throw new Error('client unavailable');
      return client.listMessages({ q: debounced, ...(accountId ? { accountId } : {}), ...(remote ? { remote: true } : {}), limit: PAGE_SIZE, cursor: pageParam || undefined });
    },
    getNextPageParam: (last) => last.next_cursor || undefined,
    enabled: client !== null && debounced.length > 0,
  });

  const rows = useMemo(() => resultsQuery.data?.pages.flatMap((page) => page.messages) ?? [], [resultsQuery.data]);
  const total = resultsQuery.data?.pages[0]?.total ?? 0;

  const applyAction = useCallback(async (message: MessageSummary, action: 'archive' | 'mark_read' | 'mark_unread' | 'star' | 'unstar') => {
    if (!client || !online) return;
    const ok = await applyMailAction(cache, client, [message.id], action);
    if (ok === false) {
      showSnackbar({ message: t('mail.inbox.actionFailed') });
    } else if (ok && action === 'archive') {
      showSnackbar({
        message: t('mobile.inbox.archived'),
        actionLabel: message.folder_id ? t('mobile.inbox.undo') : undefined,
        onAction: () => {
          if (message.folder_id) void applyMailAction(cache, client, [message.id], 'move', message.folder_id)
            .then((moved) => { if (moved === false) showSnackbar({ message: t('mail.inbox.actionFailed') }); });
        },
      });
    }
  }, [cache, client, online]);

  const openMessage = useCallback(
    (message: MessageSummary) => {
      if (onOpenThread) onOpenThread(message.thread_id);
      else showSnackbar({ message: t('mobile.inbox.readComingSoon') });
    },
    [onOpenThread],
  );
  const paint = switchPaint(colors);
  const listRef = useRef<FlatList<MessageSummary>>(null);
  const scrolledToEnd = useRef(false);
  const handleContentSizeChange = useCallback(() => {
    if (!initialScrollToEnd || scrolledToEnd.current) return;
    scrolledToEnd.current = true;
    listRef.current?.scrollToEnd({ animated: false });
  }, [initialScrollToEnd]);
  const showAccountLabel = accountId === null && accounts.length > 1;
  const accountOf = (id: string) => (showAccountLabel ? accounts.find((account) => account.id === id) : undefined);
  const emptyKey = resultsQuery.isPending ? 'mail.list.loading' : resultsQuery.isError ? 'mail.list.loadFailed' : 'mobile.search.empty';

  const header = (
    <View style={styles.header}>
      <OtpQuickStrip client={client} />
      <View style={styles.scopeBlock}>
        <Text style={[typeScale.labelMedium, { color: colors.textMuted }]}>{t('mobile.search.scopeLabel')}</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.scopeRow}>
          {initialAccountId ? (
            <FilterChip testID="search-scope-account" selected={accountId !== null} onPress={() => setAccountId(initialAccountId)}
              label={entryAccount?.display_name || entryAccount?.email_address || t('mobile.search.scopeCurrent')} />
          ) : null}
          <FilterChip testID="search-scope-all" label={t('mobile.search.scopeAll')} selected={accountId === null} onPress={() => setAccountId(null)} />
        </ScrollView>
      </View>
      <Pressable testID="search-remote-row" accessibilityRole="switch" accessibilityState={{ checked: remote }}
        accessibilityLabel={t('mobile.search.remote')} accessibilityHint={t('mobile.search.remoteHint')}
        onPress={() => setRemote((prev) => !prev)}
        style={({ pressed }) => [styles.switchRow, { borderColor: colors.outline, opacity: pressed ? 0.8 : 1 }]}>
        <View style={styles.switchText}>
          <Text style={[typeScale.bodyLarge, { color: colors.text }]}>{t('mobile.search.remote')}</Text>
          <Text style={[typeScale.bodySmall, { color: colors.textFaint }]}>{t('mobile.search.remoteHint')}</Text>
        </View>
        <Switch testID="search-remote-switch" pointerEvents="none" accessible={false} value={remote} trackColor={{ false: paint.trackOff, true: paint.trackOn }} thumbColor={remote ? paint.thumbOn : paint.thumbOff} />
      </Pressable>
      {shortQuery ? (
        <View testID="search-short-hint" style={[styles.hint, { backgroundColor: colors.surfaceVariant }]}>
          <Info size={16} color={colors.textMuted} />
          <Text style={[typeScale.bodySmall, styles.hintText, { color: colors.textMuted }]}>{t('mobile.search.shortHint')}</Text>
        </View>
      ) : null}
      {debounced.length > 0 && total > 0 ? (
        <Text style={[typeScale.labelMedium, styles.total, { color: colors.textFaint }]}>{t('mobile.search.resultCount', { total })}</Text>
      ) : null}
    </View>
  );

  return (
    <View testID="search-screen" style={[styles.screen, { backgroundColor: colors.background }]}>
      <View style={[styles.appBar, { backgroundColor: colors.surface, borderBottomColor: colors.outline, paddingTop: insets.top, paddingLeft: insets.left + space.sm, paddingRight: insets.right + space.sm }]}>
        <Pressable testID="search-back" accessibilityRole="button" accessibilityLabel={t('mail.mobile.back')} onPress={onBack} style={({ pressed }) => [styles.iconButton, { opacity: pressed ? 0.7 : 1 }]}>
          <ArrowLeft size={22} color={colors.text} />
        </Pressable>
        <View style={[styles.field, { backgroundColor: m3Colors.surfaceContainerHighest }]}>
          <Search size={24} color={m3Colors.onSurface} />
          <TextInput testID="search-input" value={query} onChangeText={setQuery}
            placeholder={t('mail.search.placeholder')} placeholderTextColor={m3Colors.onSurfaceVariant}
            accessibilityLabel={t('mail.search.inputLabel')} returnKeyType="search"
            autoFocus autoCorrect={false} autoCapitalize="none" onSubmitEditing={() => Keyboard.dismiss()}
            cursorColor={m3Colors.primary} selectionColor={m3Colors.primaryContainer} underlineColorAndroid="transparent"
            style={[m3Typography.bodyLg, styles.input, { color: m3Colors.onSurface }]} />
          {query ? <Pressable testID="search-clear" accessibilityRole="button" accessibilityLabel={t('mail.search.clear')}
            onPress={() => setQuery('')} android_ripple={{ color: m3Colors.onSurfaceVariant + '1F' }} style={styles.iconButton}>
            <X size={24} color={m3Colors.onSurfaceVariant} />
          </Pressable> : null}
        </View>
      </View>
      <FlatList
        ref={listRef}
        testID="search-results"
        data={rows}
        keyExtractor={(item) => item.id}
        renderItem={({ item }) => (
          <MessageRow message={item} accountLabel={accountOf(item.account_id)?.display_name} accountColor={accountOf(item.account_id)?.color}
            actionsDisabled={!online}
            onPress={openMessage} onToggleStar={(message) => applyAction(message, message.is_starred ? 'unstar' : 'star')}
            onArchive={(message) => applyAction(message, 'archive')}
            onToggleRead={(message) => applyAction(message, message.is_read ? 'mark_unread' : 'mark_read')} />
        )}
        ListHeaderComponent={header}
        ListEmptyComponent={
          <View style={styles.state}>
            {resultsQuery.isPending && debounced.length > 0 ? <ActivityIndicator color={colors.accent} /> : <SearchX size={28} strokeWidth={1.5} color={colors.textFaint} />}
            <Text style={[typeScale.bodyMedium, styles.stateText, { color: colors.textMuted }]}>{debounced.length === 0 ? t('mobile.search.startHint') : t(emptyKey)}</Text>
            {resultsQuery.isError ? <AppButton label={t('mail.thread.retry')} variant="outlined" onPress={() => void resultsQuery.refetch()} /> : null}
          </View>
        }
        ListFooterComponent={resultsQuery.isFetchingNextPage ? (
          <View style={styles.footer}>
            <ActivityIndicator color={colors.accent} />
            <Text style={[typeScale.labelMedium, { color: colors.textMuted }]}>{t('mail.list.loadingMore')}</Text>
          </View>
        ) : resultsQuery.isFetchNextPageError ? (
          <View style={styles.footer}><Text style={[typeScale.bodySmall, { color: colors.destructive }]}>{t('mail.list.loadFailed')}</Text>
            <AppButton label={t('mobile.inbox.retry')} variant="outlined" onPress={() => void resultsQuery.fetchNextPage()} /></View>
        ) : undefined}
        onContentSizeChange={handleContentSizeChange}
        onEndReachedThreshold={0.4}
        onEndReached={() => { if (resultsQuery.hasNextPage && !resultsQuery.isFetchingNextPage) void resultsQuery.fetchNextPage(); }}
        keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + space.xxl }]}
        initialNumToRender={12}
        maxToRenderPerBatch={12}
        windowSize={7}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  appBar: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingBottom: space.sm, borderBottomWidth: StyleSheet.hairlineWidth },
  iconButton: { width: MIN_TOUCH_SIZE, height: MIN_TOUCH_SIZE, alignItems: 'center', justifyContent: 'center', borderRadius: MIN_TOUCH_SIZE / 2 },
  field: { flex: 1, minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: m3Spacing.xs2,
    paddingStart: m3Spacing.sm, paddingEnd: m3Spacing.xs2, borderRadius: m3Shape.cornerFull },
  input: { flex: 1, minHeight: 56, paddingVertical: m3Spacing.xs2, paddingHorizontal: 0 },
  content: { flexGrow: 1 },
  header: { gap: space.md, paddingTop: space.md, paddingBottom: space.sm },
  scopeBlock: { gap: space.xs, paddingHorizontal: space.lg },
  scopeRow: { gap: space.sm },
  switchRow: { minHeight: MIN_TOUCH_SIZE, flexDirection: 'row', alignItems: 'center', gap: space.md, marginHorizontal: space.lg, paddingVertical: space.sm, borderTopWidth: StyleSheet.hairlineWidth },
  switchText: { flex: 1, gap: 2 },
  hint: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm, marginHorizontal: space.lg, padding: space.md, borderRadius: RADIUS },
  hintText: { flex: 1 },
  total: { paddingHorizontal: space.lg },
  state: { alignItems: 'center', justifyContent: 'center', gap: space.sm, padding: space.xl },
  stateText: { textAlign: 'center' },
  footer: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.sm, paddingVertical: space.lg },
});
