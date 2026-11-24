import { M3Button } from '../components/m3/M3Button';
/**
 * 归一（Unifold）安卓 AI 待确认发信审批中心（M9-T09）。
 *
 * 顶栏是标题 + 一句说明，下面一排状态筛选芯片（默认「待确认」），再下面是 20 条一页的审批卡：
 * 下拉刷新、触底续拉、空态分「没有待确认」与「筛选后为空」两种说法。深链
 * `unifold://approvals?approvalId=` 进来会先切回「待确认」，目标卡不在已加载页里就继续翻页，
 * 找到后滚进视野并高亮 2 秒。
 *
 * 批准 / 驳回都由卡片自己二次确认后再调接口；成功、以及「已被处理 / 内容不一致 / 发送失败」
 * 这类需要重看状态的失败，都 invalidate `['approvals']`，让列表与底栏角标一起刷新。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { ClipboardCheck } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  agentErrorKind, UnifoldApiError, type ApprovalListItem, type ApprovalStatus, type UnifoldClient,
} from '@unifold/shared';

import { useAuthStore } from '../auth/authStore';
import { ApprovalItemCard, type ApprovalDecision } from '../components/ApprovalItemCard';
import { showSnackbar } from '../components/SnackbarHost';
import { M3FilterChip } from '../components/m3/M3FilterChip';
import { t, type MobileTranslationKey } from '../i18n/mobileI18n';
import { useTheme } from '../theme/ThemeProvider';
import { space } from '../theme/tokens';
import { typeScale } from '../theme/typography';

/** 每页条数（与 Web 端一致）；深链高亮时长。 */
export const APPROVALS_PAGE_SIZE = 20;
const HIGHLIGHT_MS = 2000;
const EMPTY_IDS: ReadonlySet<string> = new Set();

/** 筛选芯片：`status` 缺省表示「全部」。 */
const FILTERS: { status?: ApprovalStatus; labelKey: MobileTranslationKey }[] = [
  { status: 'pending', labelKey: 'approvals.status.pending' },
  { labelKey: 'approvals.filter.all' },
  { status: 'approved_sent', labelKey: 'approvals.status.approved_sent' },
  { status: 'auto_sent', labelKey: 'approvals.status.auto_sent' },
  { status: 'rejected', labelKey: 'approvals.status.rejected' },
  { status: 'failed', labelKey: 'approvals.status.failed' },
];

/** 决定失败 → 文案 + 是否要刷新列表（已被处理 / 内容不一致 / 发送失败都要重取）。 */
function describeError(error: unknown): { message: string; refresh: boolean } {
  const kind = agentErrorKind(error);
  if (kind === 'alreadyDecided') return { message: t('errors.approvalAlreadyDecided'), refresh: true };
  if (kind === 'forbiddenApproval') return { message: t('errors.agentForbiddenApproval'), refresh: false };
  if (kind === 'bodyMismatch') return { message: t('approvals.page.errorBodyMismatch'), refresh: true };
  if (kind === 'sendFailed') return { message: t('errors.approvalSendFailed'), refresh: true };
  if (error instanceof UnifoldApiError && error.status === 401) return { message: t('errors.invalidCredentials'), refresh: false };
  if (error instanceof UnifoldApiError && error.status === 429) return { message: t('errors.rateLimited'), refresh: false };
  return { message: t('errors.network'), refresh: false };
}

export interface ApprovalsScreenProps {
  /** 缺省用登录状态机里的客户端（测试与预览可注入）。 */
  client?: UnifoldClient | null;
  /** 深链 / 通知带进来的审批单 id：自动切到「待确认」并定位高亮。 */
  approvalId?: string;
  /** 首屏筛选（预览用），缺省「待确认」。 */
  initialStatus?: ApprovalStatus | null;
  /** 首帧就展开全文的审批单 id（预览 / 深链定位用）。 */
  initialExpandedId?: string;
}

/** 审批中心主屏。 */
export function ApprovalsScreen({ client: injected, approvalId, initialStatus, initialExpandedId }: ApprovalsScreenProps) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const storeClient = useAuthStore((state) => state.client);
  const client = injected === undefined ? storeClient : injected;
  const [status, setStatus] = useState<ApprovalStatus | null>(initialStatus === undefined ? 'pending' : initialStatus);
  const [busy, setBusy] = useState<{ id: string; decision: ApprovalDecision } | null>(null);
  const [mismatchedIds, setMismatchedIds] = useState<ReadonlySet<string>>(EMPTY_IDS);
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const listRef = useRef<FlatList<ApprovalListItem>>(null);

  const query = useInfiniteQuery({
    queryKey: ['approvals', 'list', status],
    initialPageParam: 0,
    queryFn: ({ pageParam }) => {
      if (!client) throw new Error('client unavailable');
      return client.listApprovals({ ...(status ? { status } : {}), limit: APPROVALS_PAGE_SIZE, offset: pageParam });
    },
    getNextPageParam: (last, pages) =>
      last.approvals.length < APPROVALS_PAGE_SIZE ? undefined : pages.length * APPROVALS_PAGE_SIZE,
    enabled: client !== null,
  });
  const rows = useMemo(() => query.data?.pages.flatMap((page) => page.approvals) ?? [], [query.data]);
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = query;

  // 深链进来先回到「待确认」：目标卡只可能停在待确认里。
  useEffect(() => {
    if (approvalId) setStatus('pending');
  }, [approvalId]);

  const targetIndex = useMemo(
    () => (approvalId ? rows.findIndex((row) => row.id === approvalId) : -1),
    [approvalId, rows],
  );

  // 目标卡还没加载到就继续翻页（最多翻到最后一页）。
  useEffect(() => {
    if (!approvalId || targetIndex >= 0 || !hasNextPage || isFetchingNextPage) return;
    void fetchNextPage();
  }, [approvalId, targetIndex, hasNextPage, isFetchingNextPage, fetchNextPage]);

  useEffect(() => {
    if (targetIndex < 0) return;
    setHighlightId(approvalId ?? null);
    listRef.current?.scrollToIndex({ index: targetIndex, animated: true, viewPosition: 0.1 });
    const timer = setTimeout(() => setHighlightId(null), HIGHLIGHT_MS);
    return () => clearTimeout(timer);
  }, [targetIndex, approvalId]);

  const decide = useCallback(
    async (item: ApprovalListItem, decision: ApprovalDecision) => {
      if (!client || busy) return;
      setBusy({ id: item.id, decision });
      try {
        if (decision === 'approve') await client.approveApproval(item.id);
        else await client.rejectApproval(item.id);
        showSnackbar({ message: t(decision === 'approve' ? 'approvals.page.approved' : 'approvals.page.rejected') });
        await queryClient.invalidateQueries({ queryKey: ['approvals'] });
      } catch (error) {
        if (agentErrorKind(error) === 'bodyMismatch') setMismatchedIds((prev) => new Set(prev).add(item.id));
        const { message, refresh } = describeError(error);
        showSnackbar({ message });
        if (refresh) await queryClient.invalidateQueries({ queryKey: ['approvals'] });
      } finally {
        setBusy(null);
      }
    },
    [busy, client, queryClient],
  );

  const emptyText = query.isError
    ? t('errors.network')
    : query.isPending
      ? t('approvals.page.loading')
      : status === 'pending' ? t('approvals.page.emptyPendingTitle') : t('approvals.page.emptyFiltered');

  return (
    <View testID="approvals-screen" style={[styles.screen, { backgroundColor: colors.background }]}>
      <View style={[styles.appBar, {
        backgroundColor: colors.surface,
        paddingTop: insets.top + space.sm,
        paddingLeft: insets.left + space.md,
        paddingRight: insets.right + space.md,
      }]}>
        <Text accessibilityRole="header" style={[typeScale.titleLarge, { color: colors.text }]}>{t('approvals.page.title')}</Text>
        <Text style={[typeScale.bodySmall, { color: colors.textMuted }]}>{t('mobile.approvals.reviewSubtitle')}</Text>
      </View>
      <View style={[styles.chipBar, { borderBottomColor: colors.outline }]}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow} accessibilityRole="tablist">
          {FILTERS.map(({ status: value, labelKey }) => (
            <M3FilterChip key={labelKey} testID={`approvals-filter-${value ?? 'all'}`} label={t(labelKey)}
              selected={status === (value ?? null)} onPress={() => setStatus(value ?? null)} />
          ))}
        </ScrollView>
      </View>
      <FlatList
        ref={listRef}
        testID="approvals-list"
        data={rows}
        keyExtractor={(item) => item.id}
        renderItem={({ item, index }) => (client ? (
          <ApprovalItemCard
            client={client}
            item={item}
            busy={busy?.id === item.id ? busy?.decision : null}
            locked={busy !== null}
            mismatched={mismatchedIds.has(item.id)}
            highlighted={highlightId === item.id}
            initialExpanded={item.id === initialExpandedId}
            onDecide={decide}
            onReveal={() => listRef.current?.scrollToIndex({ index, animated: true, viewPosition: 0 })}
          />
        ) : null)}
        ItemSeparatorComponent={() => <View style={styles.gap} />}
        contentContainerStyle={rows.length === 0 ? styles.emptyContent : { paddingBottom: insets.bottom + space.xl }}
        refreshControl={
          <RefreshControl refreshing={query.isRefetching && !query.isFetchingNextPage} onRefresh={() => void query.refetch()}
            colors={[colors.accent]} tintColor={colors.accent} progressBackgroundColor={colors.surface} />
        }
        onEndReachedThreshold={0.4}
        onEndReached={() => {
          if (hasNextPage && !isFetchingNextPage) void fetchNextPage();
        }}
        onScrollToIndexFailed={({ index }) => listRef.current?.scrollToOffset({ offset: index * 240, animated: false })}
        ListEmptyComponent={
          <View style={styles.state}>
            {query.isPending ? <ActivityIndicator color={colors.accent} /> : <ClipboardCheck size={28} strokeWidth={1.5} color={colors.textFaint} />}
            <Text style={[typeScale.bodyMedium, styles.stateText, { color: colors.textMuted }]}>{emptyText}</Text>
            {status === 'pending' && !query.isError ? (
              <Text style={[typeScale.bodySmall, styles.stateText, { color: colors.textFaint }]}>{t('approvals.page.emptyPendingHint')}</Text>
            ) : null}
            {query.isError ? <M3Button label={t('approvals.page.retry')} variant="outlined" onPress={() => void query.refetch()} /> : null}
          </View>
        }
        ListFooterComponent={isFetchingNextPage ? <ActivityIndicator color={colors.accent} style={styles.footer} /> : undefined}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  appBar: { gap: space.xs, paddingBottom: space.sm },
  chipBar: { borderBottomWidth: StyleSheet.hairlineWidth },
  chipRow: { gap: space.sm, paddingHorizontal: space.md, paddingVertical: 6 },
  gap: { height: space.md },
  emptyContent: { flexGrow: 1, justifyContent: 'center' },
  state: { alignItems: 'center', gap: space.sm, padding: space.xl },
  stateText: { textAlign: 'center' },
  footer: { paddingVertical: space.md },
});
