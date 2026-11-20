import { applyMailAction } from '../hooks/mailActions';
/** 安卓读信页：逐封显示正文与操作，归档和废纸篓处理整段会话。 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { onlineManager, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, ArrowLeft, Forward, Reply, ReplyAll, Tag, Trash2 } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { UnifoldApiError, type BatchActionType, type Folder, type MessageDetail, type RecategorizeTarget, type UnifoldClient } from '@unifold/shared';

import { useAuthStore } from '../auth/authStore';
import { KiroweenLoadingArt, KiroweenThreadAccent } from '../components/KiroweenArt';
import { showSnackbar } from '../components/SnackbarHost';
import { AppButton, switchPaint } from '../components/ui/Primitives';
import { SheetScrim, SheetSurface } from '../components/ui/Surfaces';
import { t } from '../i18n/mobileI18n';
export type ThreadCategory = 'important' | 'promo' | 'billing' | 'otp';
import { useOnlineStatus } from '../offline/useNetworkStatus';
import { ThreadEntry } from './ThreadEntry';
import { useTheme } from '../theme/ThemeProvider';
import { MIN_TOUCH_SIZE, radius, space } from '../theme/tokens';
import { typeScale } from '../theme/typography';

/** 改分类面板的目标顺序（与网页端一致）。 */
const TARGETS: RecategorizeTarget[] = ['important', 'promo', 'billing', 'otp', 'other', 'junk'];
const EMPTY: MessageDetail[] = []; // 稳定引用：`?? []` 每帧换引用会把标已读的 effect 拖成每帧跑
/** M3 禁用态不透明度（38%）。 */
const DISABLED_OPACITY = 0.38;

/** 底部快捷条上的一枚动作：48×48dp，只有图标，读屏念标签；`disabled` 时整体 38% 不透明度。 */
function QuickAction({ testID, label, onPress, disabled = false, children }: {
  testID: string; label: string; onPress: () => void; disabled?: boolean; children: ReactNode;
}) {
  return (
    <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled }} disabled={disabled}
      onPress={onPress} style={({ pressed }) => [styles.quickAction, { opacity: disabled ? DISABLED_OPACITY : pressed ? 0.7 : 1 }]}>
      {children}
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
  const { colors, reduceMotion } = useTheme();
  const insets = useSafeAreaInsets();
  const paint = switchPaint(colors);
  // 离线时写操作一律不可点：只靠顶部提示条不够，按钮必须自己说明状态。
  const online = useOnlineStatus();
  const actionsDisabled = !online;
  const storeClient = useAuthStore((state) => state.client);
  const client = injected === undefined ? storeClient : injected;
  const writeLock = useRef(false);
  const [writing, setWriting] = useState(false);
  const [targetMessage, setTargetMessage] = useState<MessageDetail['message'] | null>(null);
  const [sheet, setSheet] = useState({ open: initialSheetOpen, remember: false, pending: false }); // 改分类面板的开关/记住规则/请求中
  const cache = useQueryClient();
  const marked = useRef(new Set<string>());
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
    if (!client || !online) return;
    const ids = messages.filter(({ message }) => !message.is_read && !marked.current.has(message.id)).map(({ message }) => message.id);
    if (!ids.length) return;
    ids.forEach((id) => marked.current.add(id));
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
      setSheet({ open: false, remember: false, pending: false }); setTargetMessage(null);
    } catch (cause) {
      const code = cause instanceof UnifoldApiError ? cause.code : '';
      showSnackbar({ message: code === 'NO_JUNK_FOLDER' ? t('mail.recategorize.noJunkFolder') : t('mobile.thread.recategorizeFailed') });
      setSheet((prev) => ({ ...prev, pending: false }));
    } finally { endWrite(); }
  };

  const closeSheet = () => { if (!writeLock.current) setSheet({ open: false, remember: false, pending: false }); };
  const rememberLabel = t('mail.recategorize.remember', { address: (targetMessage ?? latest?.message)?.from_address ?? '' });

  return (
    <View testID="thread-detail" style={[styles.screen, { backgroundColor: colors.background }]}>
      <View style={[styles.appBar, { backgroundColor: colors.surface, borderBottomColor: colors.outline, paddingTop: embedded ? space.sm : insets.top, paddingLeft: insets.left + space.xs, paddingRight: insets.right + space.xs }]}>
        {embedded ? null : <KiroweenThreadAccent />}
        {embedded ? null : (
          <Pressable testID="thread-back" accessibilityRole="button" accessibilityLabel={t('mobile.thread.back')} onPress={onBack} style={styles.iconButton}><ArrowLeft size={22} color={colors.text} /></Pressable>
        )}
        <Text numberOfLines={2} accessibilityRole="header" style={[typeScale.titleMedium, styles.subject, { color: colors.text }]}>{subject}</Text>
        <View style={{ width: MIN_TOUCH_SIZE }} />
      </View>

      {query.isPending ? <View style={styles.state}><KiroweenLoadingArt art="pumpkin" /></View> : query.isError ? (
        <View style={styles.state}>
          <Text style={[typeScale.bodyMedium, styles.stateText, { color: colors.textMuted }]}>{t('mail.thread.loadFailed')}</Text>
          <AppButton label={t('mail.thread.retry')} variant="outlined" onPress={() => void query.refetch()} />
        </View>
      ) : (
        <ScrollView testID="thread-scroll" contentContainerStyle={[styles.scroll, { paddingBottom: space.xl + insets.bottom }]}>
          {messages.map((detail) => {
            const id = detail.message.id;
            return <ThreadEntry key={id} detail={detail} client={client} otpCategory={category === 'otp' && id === latestId}
              accountLabel={accountLabel(detail.message.account_id)} online={online && !writing}
              starred={detail.message.is_starred} onToggleStar={toggleStar} onCategorize={openCategorize} />;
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
        <QuickAction testID="thread-reply" label={t('compose.title.reply')} disabled={actionsDisabled} onPress={() => compose('reply')}><Reply size={22} color={colors.text} /></QuickAction>
        <QuickAction testID="thread-reply-all" label={t('compose.title.reply_all')} disabled={actionsDisabled} onPress={() => compose('replyAll')}><ReplyAll size={22} color={colors.text} /></QuickAction>
        <QuickAction testID="thread-forward" label={t('compose.title.forward')} disabled={actionsDisabled} onPress={() => compose('forward')}><Forward size={22} color={colors.text} /></QuickAction>
        <QuickAction testID="thread-recategorize" label={t('mobile.thread.categorizeLatest')} disabled={actionsDisabled} onPress={() => latest && openCategorize(latest.message)}><Tag size={22} color={colors.text} /></QuickAction>
        <QuickAction testID="thread-archive" label={t('mail.toolbar.archive')} disabled={actionsDisabled || writing || query.isFetching || !folderRolesReady || !archiveRows.length} onPress={() => void organize('archive', archiveRows)}><Archive size={22} color={colors.text} /></QuickAction>
        <QuickAction testID="thread-trash" label={t('mail.toolbar.trash')} disabled={actionsDisabled || writing || query.isFetching || !folderRolesReady || !trashRows.length} onPress={() => void organize('trash', trashRows)}><Trash2 size={22} color={colors.destructive} /></QuickAction>
      </View>

      <Modal visible={sheet.open} transparent animationType={reduceMotion ? 'none' : 'slide'} statusBarTranslucent onRequestClose={closeSheet}>
        <View style={styles.sheetRoot}>
          <SheetScrim testID="recategorize-scrim" accessibilityLabel={t('mobile.inbox.close')} onPress={closeSheet} />
          {/* 面板内容区是不透明瓷面：磨砂感只靠顶部釉边 + float 投影 + 遮罩，底下的正文不透字。 */}
          <SheetSurface testID="recategorize-sheet" style={styles.sheet}>
            <View style={[styles.handle, { backgroundColor: colors.outline }]} />
            <Text accessibilityRole="header" style={[typeScale.titleMedium, styles.sheetTitle, { color: colors.text }]}>{t('mail.recategorize.menuLabel')}</Text>
            {TARGETS.map((target) => (
              <Pressable key={target} testID={`recategorize-${target}`} accessibilityRole="button" accessibilityLabel={t(`mail.recategorize.${target}`)} accessibilityState={{ disabled: !online || sheet.pending }} disabled={!online || sheet.pending} onPress={() => void pickTarget(target)} style={({ pressed }) => [styles.sheetRow, { backgroundColor: pressed ? colors.surfaceVariant : 'transparent' }]}>
                <Text style={[typeScale.bodyLarge, { color: colors.text }]}>{t(`mail.recategorize.${target}`)}</Text>
              </Pressable>
            ))}
            <View style={styles.rememberRow}>
              <Text style={[typeScale.bodySmall, styles.rememberText, { color: colors.textMuted }]}>{rememberLabel}</Text>
              <Switch testID="recategorize-remember" value={sheet.remember} onValueChange={(value) => setSheet((prev) => ({ ...prev, remember: value }))} accessibilityLabel={rememberLabel} trackColor={{ false: paint.trackOff, true: paint.trackOn }} thumbColor={sheet.remember ? paint.thumbOn : paint.thumbOff} />
            </View>
          </SheetSurface>
        </View>
      </Modal>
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
  quickAction: { flex: 1, maxWidth: 56, minWidth: MIN_TOUCH_SIZE, height: MIN_TOUCH_SIZE, alignItems: 'center', justifyContent: 'center', borderRadius: MIN_TOUCH_SIZE / 2 },
  sheetRoot: { flex: 1, justifyContent: 'flex-end' },
  sheet: { paddingHorizontal: space.sm },
  handle: { alignSelf: 'center', width: 32, height: 4, borderRadius: 2 },
  sheetTitle: { paddingHorizontal: space.md, paddingVertical: space.sm },
  sheetRow: { minHeight: MIN_TOUCH_SIZE, justifyContent: 'center', paddingHorizontal: space.md, borderRadius: radius.control },
  rememberRow: { minHeight: MIN_TOUCH_SIZE, flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.md, paddingVertical: space.sm },
  rememberText: { flex: 1 },
});
