import { applyMailAction } from '../hooks/mailActions';
/** 安卓读信页：逐封显示正文与操作，归档和废纸篓处理整段会话。 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { onlineManager, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, ArrowLeft, Languages, Mail, MoreHorizontal, Reply, Trash2 } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { UnifoldApiError, type Folder, type MessageDetail, type RecategorizeTarget, type UnifoldClient } from '@unifold/shared';

import { useAuthStore } from '../auth/authStore';
import { KiroweenLoadingArt } from '../components/KiroweenArt';
import { showSnackbar } from '../components/SnackbarHost';
import { AppButton } from '../components/ui/Primitives';
import { RecategorizeSheet, ThreadMoreSheet, ThreadReplySheet } from '../components/ThreadActionSheets';
import { t } from '../i18n/mobileI18n';
export type ThreadCategory = 'important' | 'promo' | 'billing' | 'otp';
import { useOnlineStatus } from '../offline/useNetworkStatus';
import { ThreadEntry } from './ThreadEntry';
import { useTheme } from '../theme/ThemeProvider';
import { MIN_TOUCH_SIZE, radius, space } from '../theme/tokens';
import { typeScale } from '../theme/typography';
import { useThreadTranslation } from './useThreadTranslation';

const EMPTY: MessageDetail[] = []; // 稳定引用：`?? []` 每帧换引用会把标已读的 effect 拖成每帧跑
/** M3 禁用态不透明度（38%）。 */
const DISABLED_OPACITY = 0.38;

/** 底部快捷条上的一枚动作：48×48dp，只有图标，读屏念标签；`disabled` 时整体 38% 不透明度。 */
function QuickAction({ testID, label, onPress, disabled = false, color, children }: {
  testID: string; label: string; onPress: () => void; disabled?: boolean; color?: string; children: ReactNode;
}) {
  const { colors } = useTheme();
  return (
    <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled }} disabled={disabled}
      onPress={onPress} style={({ pressed }) => [styles.quickAction, { opacity: disabled ? DISABLED_OPACITY : pressed ? 0.7 : 1 }]}>
      {children}<Text style={{ fontSize: 11, color: color ?? colors.text }}>{label}</Text>
    </Pressable>
  );
}

export interface ThreadDetailScreenProps {
  threadId: string;
  /** 缺省用登录状态机里的客户端（测试与预览可注入）。 */
  client?: UnifoldClient | null;
  /** 从收件箱带进来的智能分类（`otp` 时即使没认出数字也显示验证码块）。 */
  category?: ThreadCategory;
  /** 宽屏双栏嵌入：不显示返回按钮，归档后也不退出。 */
  embedded?: boolean;
  onBack?: () => void;
  /** 首帧打开改分类面板（深链与预览截图用）。 */
  initialSheetOpen?: boolean;
  /** 回复 / 全部回复 / 转发：缺省时只提示「后续版本接入」（预览与旧测试用）。 */
  onCompose?: (mode: 'reply' | 'replyAll' | 'forward', messageId: string) => void;
}

/** 对话串阅读页。 */
export function ThreadDetailScreen({ threadId, client: injected, category, embedded = false, onBack, initialSheetOpen = false, onCompose }: ThreadDetailScreenProps) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  // 离线时写操作一律不可点：只靠顶部提示条不够，按钮必须自己说明状态。
  const online = useOnlineStatus();

  const storeClient = useAuthStore((state) => state.client);
  const client = injected === undefined ? storeClient : injected;
  const writeLock = useRef(false);
  const [writing, setWriting] = useState(false);
  const actionsDisabled = !online || writing;
  const [actionSheet, setActionSheet] = useState<'reply' | 'more' | null>(null);
  const marked = useRef(new Set<string>());
  const [manualExpanded, setManualExpanded] = useState<Record<string, boolean>>({});
  const [currentCategory, setCurrentCategory] = useState<RecategorizeTarget | undefined>(category);
  const unreadVisit = useRef(new Set<string>());
  const suppressRead = useRef(false);
  useEffect(() => {
    setManualExpanded({}); unreadVisit.current.clear(); suppressRead.current = false;
    marked.current.clear(); setCurrentCategory(category); setActionSheet(null);
  }, [threadId, client, category]);
  const [targetMessage, setTargetMessage] = useState<MessageDetail['message'] | null>(null);
  const [sheet, setSheet] = useState({ open: initialSheetOpen, remember: false, pending: false }); // 改分类面板的开关/记住规则/请求中
  const cache = useQueryClient();
  const currentView = useRef<object | null>(null);
  useEffect(() => {
    currentView.current = {};
    return () => { currentView.current = null; };
  }, [client, threadId]);

  const query = useQuery({ queryKey: ['thread', threadId], enabled: client !== null, queryFn: () => (client ? client.getThread(threadId) : Promise.reject(new Error('client unavailable'))) });
  const messages = query.data?.messages ?? EMPTY;
  const accountIds = [...new Set(messages.map(({ message }) => message.account_id))];
  const folderQueries = useQueries({ queries: accountIds.map((accountId) => ({
    queryKey: ['folders', accountId],
    queryFn: async (): Promise<Folder[]> => client ? (await client.listFolders(accountId)).folders : [],
    enabled: Boolean(client), staleTime: 30_000,
  })) });
  const accountsQuery = useQuery({ queryKey: ['accounts'], queryFn: async () => client ? (await client.listAccounts()).accounts : [], enabled: Boolean(client), staleTime: 60_000 });
  const folderOf = (message: MessageDetail['message']) => folderQueries[accountIds.indexOf(message.account_id)]?.data
    ?.find((folder) => folder.id === message.folder_id && folder.account_id === message.account_id);
  const accountLabel = (accountId: string) => accountsQuery.data?.find((account) => account.id === accountId)?.email_address ?? accountId;
  const latest = messages.length > 0 ? messages[messages.length - 1] : undefined;
  const latestId = latest?.message.id;
  const translation = useThreadTranslation(threadId, latestId, client);
  const { cachedTranslation, translationOpenForCurrent, translationErrorForCurrent, isPending: translationPending, toggle: toggleTranslation, start: startTranslation } = translation;
  const subject = messages[0]?.message.subject || t('mail.thread.noSubject');
  const foldersLoading = folderQueries.some((entry) => entry.isFetching);
  const folderRolesReady = messages.length > 0 && !foldersLoading && folderQueries.every((entry) => entry.isSuccess)
    && messages.every(({ message }) => Boolean(folderOf(message)));
  const archiveRows = messages.map(({ message }) => message).filter((message) => !['archive', 'trash'].includes(folderOf(message)?.role ?? ''));
  const trashRows = messages.map(({ message }) => message).filter((message) => folderOf(message)?.role !== 'trash');

  function beginWrite() {
    if (!client || !online || writeLock.current) return false;
    writeLock.current = true; setWriting(true);
    return true;
  }
  function endWrite() { writeLock.current = false; setWriting(false); }

  // A reader marks each mail once per visit; a failed attempt may retry on a new snapshot.
  useEffect(() => {
    if (!client || !online || suppressRead.current) return;
    const ids = messages.filter(({ message }) => !message.is_read && !marked.current.has(message.id)).map(({ message }) => message.id);
    if (!ids.length) return;
    ids.forEach((id) => { marked.current.add(id); unreadVisit.current.add(id); });
    void applyMailAction(cache, client, ids, 'mark_read').then((ok) => {
      if (!ok) ids.forEach((id) => marked.current.delete(id));
    });
  }, [cache, client, messages, online]);

  // 回复/转发入口：有原邮件 id 才可用；没接导航时保留「后续版本」提示。
  const compose = useCallback((mode: 'reply' | 'replyAll' | 'forward') => {
    if (!latestId) return;
    if (onCompose) onCompose(mode, latestId);
    else showSnackbar({ message: t(mode === 'forward' ? 'mobile.thread.forwardSoon' : 'mobile.thread.replySoon') });
  }, [latestId, onCompose]);

  async function organize(action: 'archive' | 'trash', rows: MessageDetail['message'][]) {
    if (!client || !folderRolesReady || query.isFetching || !rows.length || !beginWrite()) return;
    const view = currentView.current;
    const groups = new Map<string, MessageDetail['message'][]>();
    rows.forEach((message) => groups.set(message.account_id, [...(groups.get(message.account_id) ?? []), message]));
    const moved: MessageDetail['message'][] = [];
    try {
      for (const group of groups.values()) {
        if (await applyMailAction(cache, client, group.map(({ id }) => id), action) === true) moved.push(...group);
      }
      if (currentView.current !== view) return;
      const complete = moved.length === rows.length;
      const undo = action === 'archive' && moved.length ? async () => {
        if (!onlineManager.isOnline()) { showSnackbar({ message: t('mobile.offline.writeHint') }); return; }
        const byFolder = new Map<string, string[]>();
        moved.forEach(({ folder_id, id }) => byFolder.set(folder_id, [...(byFolder.get(folder_id) ?? []), id]));
        let ok = true;
        for (const [folderId, ids] of byFolder) {
          if (await applyMailAction(cache, client, ids, 'move', folderId) !== true) ok = false;
        }
        if (!ok) showSnackbar({ message: t('mail.inbox.actionFailed') });
      } : undefined;
      showSnackbar({
        message: t(!complete ? moved.length ? 'mobile.inbox.partialActionFailed' : 'mail.inbox.actionFailed' : action === 'archive' ? 'mobile.inbox.archived' : 'mobile.thread.trashed'),
        actionLabel: undo ? t('mobile.inbox.undo') : undefined, onAction: undo,
      });
      if (complete && !embedded) onBack?.();
    } finally { endWrite(); }
  }

  async function toggleStar(message: MessageDetail['message']) {
    if (!client || !beginWrite()) return;
    try {
      if (await applyMailAction(cache, client, [message.id], message.is_starred ? 'unstar' : 'star') === false) {
        showSnackbar({ message: t('mail.inbox.actionFailed') });
      }
    } finally { endWrite(); }
  }

  const openCategorize = useCallback((message: MessageDetail['message']) => {
    if (writeLock.current) return;
    setTargetMessage(message);
    setSheet((prev) => ({ ...prev, open: true }));
  }, []);

  const pickTarget = async (target: RecategorizeTarget) => {
    const message = targetMessage ?? latest?.message;
    if (!client || !message || !beginWrite()) return;
    setSheet((prev) => ({ ...prev, pending: true }));
    const label = t(`mail.recategorize.${target}`);
    const address = message.from_address;
    try {
      const result = await client.recategorizeMessage(message.id, { target, remember: sheet.remember });
      showSnackbar({ message: result.rule ? t('mail.recategorize.doneWithRule', { target: label, address }) : t('mail.recategorize.done', { target: label }) });
      await Promise.all([cache.invalidateQueries({ queryKey: ['thread'] }), cache.invalidateQueries({ queryKey: ['messages'] }), cache.invalidateQueries({ queryKey: ['search'] })]);
      setCurrentCategory(target);
      setSheet({ open: false, remember: false, pending: false }); setTargetMessage(null);
    } catch (cause) {
      const code = cause instanceof UnifoldApiError ? cause.code : '';
      showSnackbar({ message: code === 'NO_JUNK_FOLDER' ? t('mail.recategorize.noJunkFolder') : t('mobile.thread.recategorizeFailed') });
      setSheet((prev) => ({ ...prev, pending: false }));
    } finally { endWrite(); }
  };

  async function markUnread() {
    if (!client || !messages.length || !beginWrite()) return;
    suppressRead.current = true;
    try {
      const ok = await applyMailAction(cache, client, messages.map(({ message }) => message.id), 'mark_unread');
      if (ok === true) {
        showSnackbar({ message: t('mobile.thread.markedUnread') });
        if (!embedded) onBack?.();
      } else {
        suppressRead.current = false;
        showSnackbar({ message: t('mail.inbox.actionFailed') });
      }
    } finally { endWrite(); }
  }

  const closeSheet = () => { if (!writeLock.current) setSheet({ open: false, remember: false, pending: false }); };

  return (
    <View testID="thread-detail" style={[styles.screen, { backgroundColor: colors.background }]}>
      <View style={[styles.appBar, { backgroundColor: colors.surface, borderBottomColor: colors.outline, paddingTop: embedded ? space.sm : insets.top, paddingLeft: insets.left + space.xs, paddingRight: insets.right + space.xs }]}>
        {embedded ? null : (
          <Pressable testID="thread-back" accessibilityRole="button" accessibilityLabel={t('mobile.thread.back')} onPress={onBack} style={styles.iconButton}><ArrowLeft size={22} color={colors.text} /></Pressable>
        )}
        <Text accessibilityRole="header" style={[typeScale.titleMedium, styles.subject, { color: colors.text }]}>{t('mobile.thread.title')}</Text>
        <Pressable testID="thread-mark-unread" accessibilityRole="button" accessibilityLabel={t('mail.toolbar.markUnread')}
          accessibilityState={{ disabled: actionsDisabled || !messages.length }} disabled={actionsDisabled || !messages.length}
          onPress={() => void markUnread()} style={[styles.iconButton, { opacity: actionsDisabled ? 0.38 : 1 }]}><Mail size={20} color={colors.text} /></Pressable>
      </View>

      {query.isPending ? <View style={styles.state}><KiroweenLoadingArt art="pumpkin" /></View> : query.isError ? (
        <View style={styles.state}>
          <Text style={[typeScale.bodyMedium, styles.stateText, { color: colors.textMuted }]}>{t('mail.thread.loadFailed')}</Text>
          <AppButton label={t('mail.thread.retry')} variant="outlined" onPress={() => void query.refetch()} />
        </View>
      ) : (
        <ScrollView testID="thread-scroll" contentContainerStyle={[styles.scroll, { paddingBottom: space.xl + insets.bottom }]}>
          <Text accessibilityRole="header" style={[typeScale.titleLarge, { color: colors.text }]}>{subject}</Text>
          <View style={styles.translationRow}>
            <Pressable testID="thread-translate" accessibilityRole="button"
              accessibilityLabel={translationPending ? t('mail.translate.loading') : cachedTranslation && translationOpenForCurrent ? t('mail.translate.showOriginal') : t('mail.translate.action')}
              accessibilityState={{ disabled: !client || !latestId || translationPending }}
              disabled={!client || !latestId || translationPending}
              onPress={toggleTranslation}
              style={({ pressed }) => [styles.translateButton, { borderColor: colors.outline, backgroundColor: colors.surface, opacity: pressed ? 0.7 : 1 }]}>
              {translationPending ? <ActivityIndicator size="small" color={colors.accent} /> : <Languages size={18} color={colors.accent} />}
              <Text style={[typeScale.labelLarge, { color: colors.accent }]}>{translationPending ? t('mail.translate.loading') : cachedTranslation && translationOpenForCurrent ? t('mail.translate.showOriginal') : t('mail.translate.action')}</Text>
            </Pressable>
          </View>
          {translationErrorForCurrent ? <View testID="thread-translate-error" accessibilityLiveRegion="polite" style={[styles.translateError, { borderColor: colors.destructive }]}>
            <Text style={[typeScale.bodySmall, { color: colors.destructive }]}>{translationErrorForCurrent instanceof UnifoldApiError && translationErrorForCurrent.status === 409
              ? t('mail.translate.notConfigured') : translationErrorForCurrent instanceof UnifoldApiError && translationErrorForCurrent.status === 429
                ? t('mail.translate.limit') : t('mail.translate.failedSafe')}</Text>
            {!(translationErrorForCurrent instanceof UnifoldApiError && (translationErrorForCurrent.status === 409 || translationErrorForCurrent.status === 429)) ? (
              <Pressable testID="thread-translate-retry" accessibilityRole="button" onPress={startTranslation} style={styles.retryButton}>
                <Text style={[typeScale.labelLarge, { color: colors.accent }]}>{t('mail.translate.retry')}</Text>
              </Pressable>
            ) : null}
          </View> : null}
          <View style={styles.meta}>
            {messages.length > 1 ? <Text style={[styles.pill, { backgroundColor: colors.surface, color: colors.textMuted }]}>{t('mobile.thread.messageCount', { count: messages.length })}</Text> : null}
            {currentCategory ? <Pressable testID="thread-category" accessibilityRole="button" disabled={actionsDisabled} accessibilityState={{ disabled: actionsDisabled }}
              onPress={() => latest && openCategorize(latest.message)}><Text style={[styles.pill, { backgroundColor: colors.selected, color: colors.accent }]}>{t(`mail.recategorize.${currentCategory}`)}</Text></Pressable> : null}
          </View>
          {messages.map((detail, index) => {
            const id = detail.message.id;
            const isExpanded = manualExpanded[id] ?? (index === messages.length - 1 || !detail.message.is_read || unreadVisit.current.has(id));
            return <ThreadEntry collapsed={!isExpanded}
              onToggleCollapse={index < messages.length - 1 ? () => setManualExpanded((prev) => ({ ...prev, [id]: !isExpanded })) : undefined} key={id} detail={detail} client={client} otpCategory={category === 'otp' && id === latestId}
              accountLabel={accountLabel(detail.message.account_id)} online={online && !writing}
              starred={detail.message.is_starred} onToggleStar={toggleStar} onCategorize={openCategorize}
              translated={id === latestId && translationOpenForCurrent ? cachedTranslation : undefined} />;
          })}
        </ScrollView>
      )}

      {online && messages.length > 0 && !folderRolesReady ? (
        <View style={styles.folderState}>
          <Text accessibilityLiveRegion="polite" style={[typeScale.bodySmall, { color: colors.textMuted }]}>
            {t(foldersLoading ? 'mobile.inbox.loadingFolders' : 'mobile.inbox.foldersError')}
          </Text>
          {foldersLoading ? <ActivityIndicator color={colors.accent} /> : (
            <AppButton testID="thread-folders-retry" label={t('mobile.inbox.retry')} variant="outlined"
              onPress={() => folderQueries.forEach((entry) => void entry.refetch())} />
          )}
        </View>
      ) : null}
      <View style={[styles.quickBar, { backgroundColor: colors.surface, borderTopColor: colors.outline, paddingBottom: insets.bottom + space.xs, paddingLeft: insets.left, paddingRight: insets.right }]}>
        <QuickAction testID="thread-reply" label={t('mobile.thread.replyAction')} disabled={actionsDisabled || !latestId} onPress={() => setActionSheet('reply')}><Reply size={20} color={colors.text} /></QuickAction>
        <QuickAction testID="thread-archive" label={t('mail.toolbar.archive')} disabled={actionsDisabled || query.isFetching || !folderRolesReady || !archiveRows.length} onPress={() => void organize('archive', archiveRows)}><Archive size={20} color={colors.text} /></QuickAction>
        <QuickAction testID="thread-trash" label={t('mail.toolbar.trash')} color={colors.destructive} disabled={actionsDisabled || query.isFetching || !folderRolesReady || !trashRows.length} onPress={() => void organize('trash', trashRows)}><Trash2 size={20} color={colors.destructive} /></QuickAction>
        <QuickAction testID="thread-more" label={t('mobile.thread.more')} disabled={actionsDisabled || !latestId} onPress={() => setActionSheet('more')}><MoreHorizontal size={20} color={colors.text} /></QuickAction>
      </View>

      <ThreadReplySheet open={actionSheet === 'reply'} disabled={actionsDisabled || !latestId} onClose={() => setActionSheet(null)}
        onCompose={(mode) => { setActionSheet(null); compose(mode); }} />
      <ThreadMoreSheet open={actionSheet === 'more'} disabled={actionsDisabled || !latestId} starred={latest?.message.is_starred ?? false} onClose={() => setActionSheet(null)}
        onCategorize={() => { setActionSheet(null); if (latest) openCategorize(latest.message); }}
        onUnread={() => { setActionSheet(null); void markUnread(); }}
        onStar={() => { setActionSheet(null); if (latest) void toggleStar(latest.message); }} />
      <RecategorizeSheet open={sheet.open} disabled={!online || writing} onClose={closeSheet} remember={sheet.remember}
        address={(targetMessage ?? latest?.message)?.from_address ?? ''} onPick={(target) => void pickTarget(target)}
        onRemember={(remember) => setSheet((prev) => ({ ...prev, remember }))} />
    </View>
  );
}

const styles = StyleSheet.create({
  folderState: { alignItems: 'center', padding: space.xs, gap: space.xs },
  screen: { flex: 1 },
  appBar: { flexDirection: 'row', alignItems: 'center', gap: space.xs, paddingBottom: space.xs, borderBottomWidth: StyleSheet.hairlineWidth },
  iconButton: { width: MIN_TOUCH_SIZE, height: MIN_TOUCH_SIZE, alignItems: 'center', justifyContent: 'center', borderRadius: MIN_TOUCH_SIZE / 2 },
  subject: { flex: 1 },
  state: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.md, padding: space.xl },
  stateText: { textAlign: 'center' },
  scroll: { paddingHorizontal: space.lg, paddingTop: space.md, gap: space.sm },
  quickBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderTopWidth: 1, paddingTop: space.xs },
  quickAction: { flex: 1, minHeight: 54, gap: 4, alignItems: 'center', justifyContent: 'center', borderRadius: MIN_TOUCH_SIZE / 2 },
  meta: { flexDirection: 'row', alignItems: 'center', gap: space.sm, flexWrap: 'wrap' },
  translationRow: { minHeight: MIN_TOUCH_SIZE, flexDirection: 'row', alignItems: 'center', gap: space.sm },
  translateButton: { minHeight: MIN_TOUCH_SIZE, minWidth: 112, paddingHorizontal: space.md, borderWidth: 1, borderRadius: radius.row, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.xs },
  translateError: { borderWidth: 1, borderRadius: radius.row, padding: space.sm, gap: space.xs },
  retryButton: { minHeight: MIN_TOUCH_SIZE, alignSelf: 'flex-start', justifyContent: 'center', paddingHorizontal: space.xs },
  pill: { fontSize: 12, paddingHorizontal: space.sm, paddingVertical: space.xs, borderRadius: radius.row },
});
