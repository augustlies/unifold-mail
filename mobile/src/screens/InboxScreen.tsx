/** 安卓统一收件箱：游标列表、就地范围切换与响应式读信。 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { BackHandler, FlatList, Pressable, RefreshControl, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useInfiniteQuery, useQueryClient, useIsRestoring, useQuery } from '@tanstack/react-query';
import { ArrowLeft, ChevronDown, FileText, Inbox, KeyRound, MailOpen, Pencil, Search } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { Account, ListMessagesParams, MessageSummary, UnifoldClient } from '@unifold/shared';

import { applyMailAction } from '../hooks/mailActions';
import { useAuthStore } from '../auth/authStore';
import { AccountFolderSheet, type InboxSelection, type SmartCategory } from '../components/AccountFolderSheet';
import { KiroweenEmptyArt, KiroweenHomeBanner, KiroweenLoadingArt, KiroweenThreadAccent } from '../components/KiroweenArt';
import { MessageRow } from '../components/MessageRow';
import { showSnackbar } from '../components/SnackbarHost';
import { AppButton, FilterChip } from '../components/ui/Primitives';
import { t, type MobileTranslationKey } from '../i18n/mobileI18n';
import { useTheme } from '../theme/ThemeProvider';
import { MIN_TOUCH_SIZE, radius, space } from '../theme/tokens';
import { typeScale } from '../theme/typography';
import { ThreadDetailScreen } from './ThreadDetailScreen';
import { InboxLoadingSkeleton } from './InboxLoadingSkeleton';
import { InboxBatchBar } from './InboxBatchBar';
import { useOnlineStatus } from '../offline/useNetworkStatus';

/** 双栏（列表 + 阅读位）的最小窗口宽度；左列宽度；每页条数。 */
export const TWO_PANE_MIN_WIDTH = 840;
const LIST_PANE_WIDTH = 400;
const PAGE_SIZE = 30;

const CATEGORY_FILTERS: { category?: SmartCategory; labelKey: MobileTranslationKey }[] = [
  { labelKey: 'mobile.inbox.categoryAll' },
  { category: 'important', labelKey: 'mail.smart.important' },
  { category: 'promo', labelKey: 'mail.smart.promo' },
  { category: 'billing', labelKey: 'mail.smart.billing' },
];

const ROLE_LABELS: Record<string, MobileTranslationKey> = {
  inbox: 'mail.list.roleInbox', sent: 'mail.list.roleSent', drafts: 'mail.list.roleDrafts',
  starred: 'mail.list.roleStarred', archive: 'mail.list.roleArchive', junk: 'mail.list.roleJunk',
  trash: 'mail.list.roleTrash', all: 'mail.list.roleAll', important: 'mail.list.roleImportant',
};

/** 文件夹角色 → 名称（自定义文件夹用后端给的名字）。 */
function roleLabel(role: string): string {
  return t(ROLE_LABELS[role] ?? 'mail.list.roleInbox');
}

export function selectionTitle(selection: InboxSelection, accounts: Account[]): string {
  const account = accounts.find((item) => item.id === selection.accountId);
  if (!account) {
    if (selection.unreadOnly) return t('mobile.home.unread');
    if (selection.folderRole !== 'inbox') return roleLabel(selection.folderRole);
    return t('mail.sidebar.viewInbox');
  }
  const name = account.display_name || account.email_address;
  return `${name} · ${selection.folderName || roleLabel(selection.folderRole)}`;
}

export interface InboxScreenProps {
  client?: UnifoldClient | null;
  onSearch?: (accountId?: string) => void;
  onBack?: () => void;
  onOpenOtp?: () => void;
  homeHeader?: ReactNode;
  onCompose?: () => void;
  onAddAccount?: () => void;
  onOpenDrafts?: () => void;
  onOpenThread?: (threadId: string, category?: SmartCategory) => void;
  onComposeMessage?: (mode: 'reply' | 'replyAll' | 'forward', messageId: string) => void;
  initialSelection?: InboxSelection;
  initialCategory?: SmartCategory;
  initialSheetOpen?: boolean;
  initialScrollToEnd?: boolean;
}

export function InboxScreen({
  client: injected,
  initialSelection,
  initialCategory,
  initialSheetOpen = false,
  initialScrollToEnd = false,
  onSearch,
  onBack,
  onCompose,
  onAddAccount,
  onOpenDrafts,
  onOpenThread,
  onComposeMessage,
  onOpenOtp,
  homeHeader,
}: InboxScreenProps) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const online = useOnlineStatus();
  const storeClient = useAuthStore((state) => state.client);
  const client = injected === undefined ? storeClient : injected;
  const isRestoring = useIsRestoring();
  const wide = width >= TWO_PANE_MIN_WIDTH;
  const fabBottom = insets.bottom + space.lg;

  const batchLock = useRef(false);
  const [selection, updateSelection] = useState<InboxSelection>(
    initialSelection ?? { accountId: null, folderRole: 'inbox', category: initialCategory },
  );
  useEffect(() => { if (initialSelection) updateSelection(initialSelection); }, [initialSelection]);
  const setSelection: typeof updateSelection = (next) => { if (!batchLock.current) updateSelection(next); };
  const [sheetOpen, setSheetOpen] = useState(initialSheetOpen);
  const [selectedThread, setSelectedThread] = useState<{ threadId: string; category?: SmartCategory } | null>(null);
  const [selectedRows, setSelectedRows] = useState<MessageSummary[]>([]);
  const selectionMode = selectedRows.length > 0;
  const listRef = useRef<FlatList<MessageSummary>>(null);
  const scrolledToEnd = useRef(false);
  const cache = useQueryClient();

  const accountsQuery = useQuery({
    queryKey: ['accounts'],
    queryFn: async (): Promise<Account[]> => (client ? (await client.listAccounts()).accounts : []),
    enabled: client !== null && !isRestoring,
  });
  const accounts = accountsQuery.data ?? [];

  const params = useMemo<ListMessagesParams>(
    () => ({
      ...(selection.accountId ? { accountId: selection.accountId } : {}),
      folderRole: selection.folderRole,
      ...(selection.folderId ? { folderId: selection.folderId } : {}),
      ...(selection.unreadOnly ? { unreadOnly: true } : {}),
      ...(selection.category ? { category: selection.category } : {}),
      limit: PAGE_SIZE,
    }),
    [selection],
  );

  const messagesQuery = useInfiniteQuery({
    queryKey: ['messages', params],
    initialPageParam: '',
    queryFn: ({ pageParam }) => {
      if (!client) throw new Error('client unavailable');
      return client.listMessages({ ...params, cursor: pageParam || undefined });
    },
    getNextPageParam: (last) => last.next_cursor || undefined,
    enabled: client !== null && !isRestoring,
  });

  const rows = useMemo(() => messagesQuery.data?.pages.flatMap((page) => page.messages) ?? [], [messagesQuery.data]);

  const applyAction = useCallback(async (message: MessageSummary, action: 'archive' | 'mark_read' | 'mark_unread') => {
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

  const openMessage = useCallback((message: MessageSummary) => {
    if (wide) setSelectedThread({ threadId: message.thread_id, category: selection.category });
    else onOpenThread?.(message.thread_id, selection.category);
  }, [onOpenThread, selection.category, wide]);

  useEffect(() => setSelectedThread(null), [selection]); useEffect(() => setSelectedRows([]), [selection]);

  const toggleSelectedRow = useCallback((message: MessageSummary) => {
    if (batchLock.current) return;
    setSelectedRows((rows) => rows.some((row) => row.id === message.id)
      ? rows.filter((row) => row.id !== message.id) : [...rows, message]);
  }, []);
  const startSelection = useCallback((message: MessageSummary) => {
    if (batchLock.current) return;
    setSelectedRows((rows) => rows.some((row) => row.id === message.id) ? rows : [...rows, message]);
  }, []);

  useEffect(() => {
    if (!selectionMode && !selectedThread && !onBack) return undefined;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (selectionMode) { if (!batchLock.current) setSelectedRows([]); return true; }
      if (selectedThread) { setSelectedThread(null); return true; }
      if (onBack) { onBack(); return true; }
      return false;
    });
    return () => sub.remove();
  }, [selectionMode, selectedThread, onBack]);

  const handleContentSizeChange = useCallback(() => {
    if (!initialScrollToEnd || scrolledToEnd.current) return;
    scrolledToEnd.current = true;
    listRef.current?.scrollToEnd({ animated: false });
  }, [initialScrollToEnd]);
  const title = selectionTitle(selection, accounts);
  const categoryLabel = selection.category ? t(`mail.smart.${selection.category}` as MobileTranslationKey) : undefined;
  const showAccountLabel = selection.accountId === null && accounts.length > 1;
  const accountOf = (id: string) => (showAccountLabel ? accounts.find((account) => account.id === id) : undefined);
  const emptyKey = messagesQuery.isPending ? 'mail.list.loading' : messagesQuery.isError ? 'mail.list.loadFailed' : selection.category ? 'mail.smart.empty' : 'mail.list.empty';
  const emptyText = t(emptyKey);

  const list = (
    <FlatList
      ref={listRef}
      testID="inbox-list"
      data={rows}
      keyExtractor={(item) => item.id}
      renderItem={({ item }) => (
        <MessageRow
          message={item}
          accountLabel={accountOf(item.account_id)?.display_name}
          accountColor={accountOf(item.account_id)?.color}
          categoryLabel={categoryLabel}
          selected={selectionMode ? selectedRows.some((row) => row.id === item.id) : wide && selectedThread?.threadId === item.thread_id}
          selectionMode={selectionMode}
          actionsDisabled={!online || selectionMode}
          onLongPress={startSelection}
          onPress={(message) => selectionMode ? toggleSelectedRow(message) : openMessage(message)}
          onArchive={(message) => void applyAction(message, 'archive')}
          onToggleRead={(message) => void applyAction(message, message.is_read ? 'mark_unread' : 'mark_read')}
        />
      )}
      refreshControl={
        <RefreshControl refreshing={messagesQuery.isRefetching && !messagesQuery.isFetchingNextPage} onRefresh={() => void messagesQuery.refetch()} colors={[colors.accent]} tintColor={colors.accent} progressBackgroundColor={colors.surface} />
      }
      onContentSizeChange={handleContentSizeChange}
      onEndReachedThreshold={0.4}
      onEndReached={() => { if (messagesQuery.hasNextPage && !messagesQuery.isFetchingNextPage && !messagesQuery.isFetchNextPageError) void messagesQuery.fetchNextPage(); }}
      ListEmptyComponent={
        messagesQuery.isPending ? <InboxLoadingSkeleton /> : <View style={styles.state}>
          {messagesQuery.isError ? (
            <Inbox size={28} strokeWidth={1.5} color={colors.textFaint} />
          ) : (
            <KiroweenEmptyArt fallback={<Inbox size={28} strokeWidth={1.5} color={colors.textFaint} />} />
          )}
          <Text style={[typeScale.bodyMedium, styles.stateText, { color: colors.textMuted }]}>{emptyText}</Text>
          {messagesQuery.isError ? <AppButton label={t('mail.thread.retry')} variant="outlined" onPress={() => void messagesQuery.refetch()} /> : null}
          {accountsQuery.isSuccess && accounts.length === 0 ? <AppButton testID="home-add-account" label={t('mobile.home.addAccount')} onPress={onAddAccount} /> : null}
        </View>
      }
      ListFooterComponent={
        messagesQuery.isFetchingNextPage ? (
          <View style={styles.footer}>
            <KiroweenLoadingArt size={22} art="pumpkin" />
            <Text style={[typeScale.labelMedium, { color: colors.textMuted }]}>{t('mail.list.loadingMore')}</Text>
          </View>
        ) : messagesQuery.isFetchNextPageError ? (
          <View style={styles.footer}><Text style={[typeScale.bodySmall, { color: colors.destructive }]}>{t('mail.list.loadFailed')}</Text>
            <AppButton label={t('mobile.inbox.retry')} variant="outlined" onPress={() => void messagesQuery.fetchNextPage()} /></View>
        ) : undefined
      }
      contentContainerStyle={rows.length === 0 && !messagesQuery.isPending ? [styles.emptyContent, { paddingBottom: insets.bottom }] : { paddingBottom: fabBottom + MIN_TOUCH_SIZE + space.xs }}
      initialNumToRender={12}
      maxToRenderPerBatch={12}
      windowSize={7}
    />
  );

  return (
    <View testID="inbox-screen" style={[styles.screen, { backgroundColor: colors.background }]}>
      <View style={[styles.appBar, { backgroundColor: colors.surface, paddingTop: insets.top, paddingLeft: insets.left + space.sm, paddingRight: insets.right + space.sm }]}>
        <KiroweenThreadAccent testID="kiroween-inbox-accent" />
        {homeHeader ? <View style={styles.homeBrand}>{homeHeader}</View> : null}
        {onBack ? (
          <Pressable testID="inbox-back" accessibilityRole="button" accessibilityLabel={t('mobile.thread.back')}
            onPress={() => { if (!batchLock.current) { if (selectionMode) setSelectedRows([]); else if (wide && selectedThread) setSelectedThread(null); else onBack(); } }}
            style={({ pressed }) => [styles.iconButton, { opacity: pressed ? 0.7 : 1 }]}>
            <ArrowLeft size={20} color={colors.text} />
          </Pressable>
        ) : null}
        <Pressable testID="inbox-switch" accessibilityRole="button" accessibilityLabel={t('mobile.inbox.switchMailbox', { name: title })} onPress={() => setSheetOpen(true)} style={({ pressed }) => [styles.titleButton, { opacity: pressed ? 0.7 : 1 }]}>
          <Text numberOfLines={1} style={[typeScale.headlineSmall, styles.title, { color: colors.text }]}>{title}</Text>
          <ChevronDown size={20} color={colors.textMuted} />
        </Pressable>
        <Pressable testID="inbox-search" accessibilityRole="button" accessibilityLabel={t('mail.search.inputLabel')} onPress={() => (onSearch ? onSearch(selection.accountId ?? undefined) : showSnackbar({ message: t('mobile.inbox.searchComingSoon') }))} style={({ pressed }) => [styles.iconButton, { opacity: pressed ? 0.7 : 1 }]}>
          <Search size={20} color={colors.text} />
        </Pressable>
        <Pressable testID="inbox-app-drafts" accessibilityRole="button" accessibilityLabel={t('mobile.compose.draftsTitle')} onPress={onOpenDrafts} style={({ pressed }) => [styles.iconButton, { opacity: pressed ? 0.7 : 1 }]}><FileText size={20} color={colors.text} /></Pressable>
      </View>
      <KiroweenHomeBanner />
      <View style={[styles.chipBar, { borderBottomColor: colors.outline }]}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
          <FilterChip testID="home-quick-all" label={t('mobile.inbox.categoryAll')} selected={!selection.unreadOnly && selection.folderRole === 'inbox' && !selection.category} onPress={() => setSelection({ accountId: selection.accountId, folderRole: 'inbox' })} />
          <FilterChip testID="home-quick-unread" label={t('mobile.home.unread')} selected={Boolean(selection.unreadOnly)} onPress={() => setSelection({ accountId: selection.accountId, folderRole: 'inbox', unreadOnly: true })} />
          <FilterChip testID="home-quick-starred" label={t('mobile.home.starred')} selected={selection.folderRole === 'starred'} onPress={() => setSelection({ accountId: selection.accountId, folderRole: 'starred' })} />
          <Pressable testID="home-quick-otp" accessibilityRole="button" accessibilityLabel={t('mobile.search.otpTitle')} onPress={onOpenOtp} style={({ pressed }) => [styles.otpChip, { backgroundColor: colors.secondaryButton, borderColor: colors.inputBorder, opacity: pressed ? 0.72 : 1 }]}>
            <KeyRound size={16} color={colors.accent} />
            <Text style={[typeScale.labelLarge, { color: colors.text }]}>{t('mobile.search.otpTitle')}</Text>
          </Pressable>
        </ScrollView>
      </View>
      <View style={[styles.chipBar, { borderBottomColor: colors.outline }]}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
          {CATEGORY_FILTERS.map(({ category, labelKey }) => (
            <FilterChip key={category ?? 'all'} testID={`inbox-filter-${category ?? 'all'}`} label={t(labelKey)} selected={(selection.category ?? null) === (category ?? null)} onPress={() => setSelection((prev) => ({ ...prev, category }))} />
          ))}
        </ScrollView>
      </View>
      <View style={styles.body}>
        <View style={wide ? styles.listPane : styles.listFill}>{list}</View>
        {wide ? (
          <View testID="inbox-reading-pane" style={[styles.readingPane, { borderLeftColor: colors.outline }]}>
            {selectedThread ? (
              <ThreadDetailScreen threadId={selectedThread.threadId} client={client} category={selectedThread.category} embedded onBack={() => setSelectedThread(null)} onCompose={onComposeMessage} />
            ) : (
              <View style={styles.state}>
                <MailOpen size={28} strokeWidth={1.5} color={colors.textFaint} />
                <Text style={[typeScale.bodyMedium, styles.stateText, { color: colors.textMuted }]}>{t('mail.inbox.selectPrompt')}</Text>
              </View>
            )}
          </View>
        ) : null}
      </View>
      {/* 宽屏正在阅读时藏起 FAB：它悬在右栏底部，正好压住阅读页底部的快捷操作栏。 */}
      {selectionMode ? <InboxBatchBar selected={selectedRows} selectionFolderRole={selection.folderRole} client={client} accounts={accounts} writeLock={batchLock} onChange={(next) => setSelectedRows((current) => current === selectedRows ? next : current)} /> : wide && selectedThread ? null : (
        <Pressable testID="inbox-compose" accessibilityRole="button" accessibilityLabel={t('mobile.inbox.compose')} onPress={onCompose ?? (() => showSnackbar({ message: t('mobile.inbox.composeComingSoon') }))} style={({ pressed }) => [styles.fab, { backgroundColor: colors.primary, bottom: fabBottom, opacity: pressed ? 0.85 : 1 }]}>
          <Pencil size={18} color={colors.onPrimary} />
          <Text style={[typeScale.labelLarge, { color: colors.onPrimary }]}>{t('mobile.inbox.compose')}</Text>
        </Pressable>
      )}
      <AccountFolderSheet visible={sheetOpen} onClose={() => setSheetOpen(false)} accounts={accounts} client={client} selection={selection} onSelect={setSelection} />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  appBar: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingBottom: space.sm },
  homeBrand: { minHeight: MIN_TOUCH_SIZE, flexDirection: 'row', alignItems: 'center', gap: space.xs },
  otpChip: { minHeight: MIN_TOUCH_SIZE, flexDirection: 'row', alignItems: 'center', gap: space.xs, paddingHorizontal: space.md, borderRadius: radius.pill, borderWidth: 1 },
  titleButton: { flex: 1, minHeight: MIN_TOUCH_SIZE, flexDirection: 'row', alignItems: 'center', gap: space.xs, paddingLeft: space.sm },
  title: { flexShrink: 1 },
  iconButton: { width: MIN_TOUCH_SIZE, height: MIN_TOUCH_SIZE, alignItems: 'center', justifyContent: 'center', borderRadius: MIN_TOUCH_SIZE / 2 },
  chipBar: { borderBottomWidth: StyleSheet.hairlineWidth },
  chipRow: { gap: space.sm, paddingHorizontal: space.lg, paddingVertical: space.sm },
  body: { flex: 1, flexDirection: 'row' },
  listFill: { flex: 1 }, listPane: { width: LIST_PANE_WIDTH },
  readingPane: { flex: 1, borderLeftWidth: StyleSheet.hairlineWidth },
  emptyContent: { flexGrow: 1, justifyContent: 'center' },
  state: { alignItems: 'center', justifyContent: 'center', gap: space.sm, padding: space.xl },
  stateText: { textAlign: 'center' },
  footer: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.sm, paddingVertical: space.lg },
  fab: { position: 'absolute', right: space.lg, minHeight: MIN_TOUCH_SIZE + space.xs, flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.lg, borderRadius: radius.card },
});
