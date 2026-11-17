/**
 * 归一（Unifold）安卓控制台 · 安全审计日志（M9-T12）。
 *
 * 执行者筛选芯片（全部 / 人类 / AI 令牌 / 系统）与动作关键词搜索框都在前端过滤：请求始终按
 * 原始页大小 `AUDIT_PAGE_SIZE`（20）拉取，「加载更多」只按页大小推进 `offset`，筛选不会打乱
 * 分页。列表用虚拟化 `FlatList`，支持下拉刷新与触底续拉；空态分「还没有记录」与「筛选后为空」
 * 两种说法，加载失败给重试入口。参数摘要的脱敏由服务端完成，这里只展示。
 */
import { useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useInfiniteQuery } from '@tanstack/react-query';
import { FileText } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { agentErrorKind, UnifoldApiError, type UnifoldClient } from '@unifold/shared';

import { useAuthStore } from '../auth/authStore';
import { AuditLogCard } from '../components/AuditLogCard';
import { AppButton, AppInput, FilterChip } from '../components/ui/Primitives';
import { t, type MobileTranslationKey } from '../i18n/mobileI18n';
import { useTheme } from '../theme/ThemeProvider';
import { RADIUS, space } from '../theme/tokens';
import { typeScale } from '../theme/typography';

/** 每页条数（与网页端一致）：「加载更多」永远按这个页大小推进 offset。 */
export const AUDIT_PAGE_SIZE = 20;

/** 执行者筛选：`all` 不过滤，其余按 `actor_type` 过滤。 */
export type AuditActorFilter = 'all' | 'user' | 'agent_token' | 'system';

const FILTERS: { value: AuditActorFilter; labelKey: MobileTranslationKey }[] = [
  { value: 'all', labelKey: 'audit.actor.all' }, { value: 'user', labelKey: 'audit.actor.user' },
  { value: 'agent_token', labelKey: 'audit.actor.agent_token' }, { value: 'system', labelKey: 'audit.actor.system' },
];

/** 失败原因：Agent 令牌越权、登录过期、限流各有专门文案，其余回后端消息或通用文案。 */
function describeError(error: unknown): string {
  if (agentErrorKind(error) === 'forbiddenAuditLog') return t('errors.agentForbiddenAuditLog');
  if (error instanceof UnifoldApiError) {
    if (error.status === 401) return t('errors.invalidCredentials');
    if (error.status === 403) return t('errors.agentForbiddenAuditLog');
    if (error.status === 429) return t('errors.rateLimited');
    return error.message || t('errors.generic');
  }
  return t('errors.network');
}

/** 加载骨架：两张灰条卡（DESIGN.md：加载用 Skeleton，不用居中转圈）。 */
function AuditSkeleton() {
  const { colors } = useTheme();
  return (
    <View testID="audit-loading" accessible accessibilityLabel={t('audit.page.loading')} style={styles.skeletonList}>
      {[0, 1].map((key) => (
        <View key={key} style={[styles.skeletonCard, { backgroundColor: colors.surface, borderColor: colors.outline }]}>
          <View style={[styles.skeletonBar, { width: '42%', backgroundColor: colors.surfaceVariant }]} />
          <View style={[styles.skeletonBar, { width: '68%', backgroundColor: colors.surfaceVariant }]} />
        </View>
      ))}
    </View>
  );
}

export interface AuditLogsViewProps {
  /** 缺省用登录状态机里的客户端（测试与预览可注入）。 */
  client?: UnifoldClient | null;
  /** 首屏执行者筛选（预览与深链用），缺省「全部」。 */
  initialActor?: AuditActorFilter;
  /** 首屏动作关键词（预览与深链用），缺省空。 */
  initialKeyword?: string;
  /** 首屏就展开这一条的参数摘要（预览截图用）。 */
  initialExpandedId?: number;
}

/** 控制台「审计日志」页：筛选 + 关键词 + 分页列表。 */
export function AuditLogsView({
  client: injected,
  initialActor = 'all',
  initialKeyword = '',
  initialExpandedId,
}: AuditLogsViewProps) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const storeClient = useAuthStore((state) => state.client);
  const client = injected === undefined ? storeClient : injected;
  const [actor, setActor] = useState<AuditActorFilter>(initialActor);
  const [keyword, setKeyword] = useState(initialKeyword);

  const query = useInfiniteQuery({
    queryKey: ['audit-logs'],
    initialPageParam: 0,
    queryFn: ({ pageParam }) => {
      if (!client) throw new Error('client unavailable');
      return client.listAuditLogs({ limit: AUDIT_PAGE_SIZE, offset: pageParam });
    },
    // 页大小固定 20：下一页 offset = 已取页数 × 20，与筛选后的可见条数无关。
    getNextPageParam: (last, pages) =>
      last.audit_logs.length < AUDIT_PAGE_SIZE ? undefined : pages.length * AUDIT_PAGE_SIZE,
    enabled: client !== null,
  });

  const all = useMemo(() => query.data?.pages.flatMap((page) => page.audit_logs) ?? [], [query.data]);
  const needle = keyword.trim().toLowerCase();
  const visible = useMemo(
    () => all.filter((entry) => (actor === 'all' || entry.actor_type === actor)
      && (needle === '' || entry.action.toLowerCase().includes(needle))),
    [actor, all, needle],
  );
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = query;

  return (
    <View testID="audit-logs-view" style={styles.screen}>
      <View style={[styles.filters, { borderBottomColor: colors.outline }]}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}
          accessibilityRole="tablist" accessibilityLabel={t('audit.page.actorFilterLabel')}>
          {FILTERS.map(({ value, labelKey }) => (
            <FilterChip key={value} testID={`audit-filter-${value}`} label={t(labelKey)}
              selected={actor === value} onPress={() => setActor(value)} />
          ))}
        </ScrollView>
        <AppInput testID="audit-keyword" label={t('audit.page.keywordLabel')} value={keyword}
          onChangeText={setKeyword} placeholder={t('audit.page.keywordPlaceholder')}
          autoCapitalize="none" autoCorrect={false} returnKeyType="search" />
      </View>

      <FlatList
        testID="audit-list"
        data={visible}
        keyExtractor={(item) => String(item.id)}
        renderItem={({ item }) => <AuditLogCard entry={item} defaultOpen={item.id === initialExpandedId} />}
        contentContainerStyle={visible.length === 0 ? styles.emptyContent
          : [styles.listContent, { paddingBottom: insets.bottom + space.md }]}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        refreshControl={<RefreshControl refreshing={query.isRefetching && !query.isFetchingNextPage}
          onRefresh={() => void query.refetch()} colors={[colors.accent]} tintColor={colors.accent}
          progressBackgroundColor={colors.surface} />}
        onEndReachedThreshold={0.4}
        onEndReached={() => {
          if (hasNextPage && !isFetchingNextPage) void fetchNextPage();
        }}
        ListEmptyComponent={
          query.isPending ? (
            <AuditSkeleton />
          ) : query.isError ? (
            <View style={styles.state}>
              <Text style={[typeScale.bodyMedium, styles.stateText, { color: colors.textMuted }]}>{describeError(query.error)}</Text>
              <AppButton label={t('audit.page.retry')} variant="outlined" onPress={() => void query.refetch()} />
            </View>
          ) : all.length === 0 ? (
            <View style={styles.state}>
              <FileText size={28} strokeWidth={1.5} color={colors.textFaint} />
              <Text style={[typeScale.bodyMedium, styles.stateText, { color: colors.textMuted }]}>{t('audit.page.emptyTitle')}</Text>
              <Text style={[typeScale.bodySmall, styles.stateText, { color: colors.textFaint }]}>{t('audit.page.emptyHint')}</Text>
            </View>
          ) : (
            <View style={styles.state}>
              <Text style={[typeScale.bodyMedium, styles.stateText, { color: colors.textMuted }]}>{t('audit.page.noMatch')}</Text>
            </View>
          )
        }
        ListFooterComponent={
          visible.length === 0 ? undefined : isFetchingNextPage ? (
            <ActivityIndicator color={colors.accent} style={styles.footer} />
          ) : hasNextPage ? (
            <View style={styles.footer}>
              <AppButton testID="audit-load-more" label={t('mobile.audit.loadMore')} variant="outlined"
                onPress={() => void fetchNextPage()} />
            </View>
          ) : (
            <Text style={[typeScale.bodySmall, styles.footerText, { color: colors.textFaint }]}>
              {t('mobile.audit.loadedCount', { count: visible.length })}
            </Text>
          )
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  filters: { gap: space.sm, paddingHorizontal: space.md, paddingTop: space.sm, paddingBottom: space.md, borderBottomWidth: 1 },
  chipRow: { gap: space.sm },
  listContent: { padding: space.md, gap: space.sm, flexGrow: 1 },
  emptyContent: { flexGrow: 1, justifyContent: 'center', padding: space.md },
  state: { alignItems: 'center', gap: space.sm, paddingVertical: space.xl, paddingHorizontal: space.lg },
  stateText: { textAlign: 'center' },
  footer: { paddingVertical: space.md },
  footerText: { paddingVertical: space.md, textAlign: 'center' },
  skeletonList: { gap: space.sm, paddingTop: space.xs },
  skeletonCard: { gap: space.sm, padding: space.lg, borderRadius: RADIUS, borderWidth: 1 },
  skeletonBar: { height: 12, borderRadius: RADIUS },
});
