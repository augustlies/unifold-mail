/**
 * 归一（Unifold）安卓对话串阅读页（M9-T07b）。
 *
 * 会话内邮件按时间正序排：**最新一封默认展开**，更早的历史折叠成一行摘要，点行头展开/收起
 * （`LayoutAnimation`，系统开了「移除动画」时直接切换）。展开后依次是收件人行、验证码块（分类
 * 是 `otp` 或正文里认出 4–8 位数字时）、正文（HTML 走 `SafeEmailWebView` 消毒渲染，只有纯文本
 * 时给可选中文本 + 复制）与附件列表。打开即标已读（每封只发一次）；顶栏返回 + 星标，底部快捷
 * 条回复、转发、改分类、归档、移入废纸篓，改分类是 M3 底部面板（六个目标 + 「以后都这样分」）。
 * 按钮 ≥48dp、带中英文读屏标签，颜色只用主题语义角色。
 *
 * M9-FIX4：离线时这六个写操作全部置灰（`disabled` + `accessibilityState.disabled` +
 * 整体 0.38 不透明度），点按不触发任何动作，恢复联网自动恢复可点；正文阅读、历史折叠与
 * 已缓存附件不受影响。
 */
import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, LayoutAnimation, Modal, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import * as Clipboard from 'expo-clipboard';
import { Archive, ArrowLeft, ChevronDown, ChevronUp, Forward, Reply, ReplyAll, Star, Tag, Trash2 } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { UnifoldApiError, type BatchActionType, type MessageDetail, type RecategorizeTarget, type UnifoldClient } from '@unifold/shared';

import { useAuthStore } from '../auth/authStore';
import { AttachmentList } from '../components/AttachmentList';
import { OtpCodeBanner } from '../components/OtpCodeBanner';
import { SafeEmailWebView } from '../components/SafeEmailWebView';
import { showSnackbar } from '../components/SnackbarHost';
import { AppButton, switchPaint } from '../components/ui/Primitives';
import { AddressText } from '../components/ui/AddressText';
import { SheetScrim, SheetSurface } from '../components/ui/Surfaces';
import { t } from '../i18n/mobileI18n';
export type ThreadCategory = 'important' | 'promo' | 'billing' | 'otp';
import { useOnlineStatus } from '../offline/useNetworkStatus';
import { extractOtpCode } from '../security/sanitizeEmailHtml';
import { useTheme } from '../theme/ThemeProvider';
import { MIN_TOUCH_SIZE, radius, space } from '../theme/tokens';
import { tabularNums, typeScale } from '../theme/typography';

/** 改分类面板的目标顺序（与网页端一致）。 */
const TARGETS: RecategorizeTarget[] = ['important', 'promo', 'billing', 'otp', 'other', 'junk'];
const EMPTY: MessageDetail[] = []; // 稳定引用：`?? []` 每帧换引用会把标已读的 effect 拖成每帧跑
/** M3 禁用态不透明度（38%）。 */
const DISABLED_OPACITY = 0.38;

/** 邮件时间：MM-DD HH:mm（本地时区，跨年才带年份；后端时间戳可能是秒或毫秒）。 */
function formatMoment(value: number): string {
  if (!value) return '';
  const date = new Date(value > 1e11 ? value : value * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  const year = date.getFullYear() === new Date().getFullYear() ? '' : `${date.getFullYear()}-`;
  return `${year}${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** 纯文本兜底：HTML 去标签后压成一行，只用于验证码提取。 */
function textOf(detail: MessageDetail): string {
  if (detail.body_plain) return detail.body_plain;
  return (detail.body_html || '').replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ');
}

/** 会话里的一封邮件：折叠时一行摘要，展开时验证码块 + 正文 + 附件。 */
const ThreadEntry = memo(function ThreadEntry({ detail, expanded, client, otpCategory, onToggle }: {
  detail: MessageDetail; expanded: boolean; client: UnifoldClient | null; otpCategory: boolean; onToggle: () => void;
}) {
  const { colors } = useTheme();
  const message = detail.message;
  const sender = message.from_name || message.from_address || t('mail.reader.unknownSender');
  const code = useMemo(() => extractOtpCode(textOf(detail)), [detail]);
  const to = useMemo(() => {
    try {
      return (JSON.parse(message.to_json || '[]') as { name?: string; address?: string }[]).map((item) => [item.name, item.address].filter(Boolean).join(' ')).filter(Boolean).join('、');
    } catch {
      return '';
    }
  }, [message.to_json]);
  const copyBody = () => void Clipboard.setStringAsync(detail.body_plain).then(
    () => showSnackbar({ message: t('mobile.thread.bodyCopied') }),
    () => showSnackbar({ message: t('mobile.thread.copyFailed') }),
  );

  return (
    <View style={[styles.entry, { borderBottomColor: colors.outline }]}>
      <Pressable
        testID={`thread-entry-${message.id}`}
        accessibilityRole="button"
        accessibilityLabel={expanded ? t('mobile.thread.collapseMessage', { name: sender }) : t('mobile.thread.expandMessage', { name: sender })}
        onPress={onToggle}
        style={styles.entryHead}
      >
        <View style={[styles.avatar, { backgroundColor: colors.selected }]}>
          <Text style={[typeScale.labelLarge, { color: colors.text }]}>{Array.from(sender)[0]?.toUpperCase() ?? '?'}</Text>
        </View>
        <View style={styles.entryText}>
          <Text numberOfLines={1} style={[typeScale.bodyMedium, styles.sender, { color: colors.text }]}>{sender}</Text>
          {expanded ? (
            <AddressText address={message.from_address} style={[typeScale.labelSmall, { color: colors.textMuted }]} />
          ) : (
            <Text numberOfLines={1} style={[typeScale.labelSmall, { color: colors.textMuted }]}>
              {message.snippet || t('mail.reader.noSnippet')}
            </Text>
          )}
        </View>
        <Text style={[typeScale.labelSmall, tabularNums, { color: colors.textMuted }]}>{formatMoment(message.received_at || message.sent_at)}</Text>
        {expanded ? <ChevronUp size={18} color={colors.textMuted} /> : <ChevronDown size={18} color={colors.textMuted} />}
      </Pressable>
      {expanded ? (
        <View style={styles.entryBody}>
          <Text style={[typeScale.labelSmall, { color: colors.textMuted }]}>{t('mail.reader.to', { recipients: to || t('mail.reader.emptyValue') })}</Text>
          {otpCategory || code ? <OtpCodeBanner code={code} source={sender} /> : null}
          {detail.body_html ? (
            <SafeEmailWebView html={detail.body_html} plainText={detail.body_plain} title={t('mail.reader.bodyTitleWithId', { id: message.id })} />
          ) : (
            <View style={styles.plain}>
              <Text style={[typeScale.labelSmall, { color: colors.textFaint }]}>{t('mobile.thread.plainOnly')}</Text>
              <Text selectable style={[typeScale.bodyMedium, { color: colors.text }]}>{detail.body_plain || t('mail.reader.noSnippet')}</Text>
              <Pressable accessibilityRole="button" accessibilityLabel={t('mobile.thread.copyBody')} onPress={copyBody} style={styles.textAction}>
                <Text style={[typeScale.labelLarge, { color: colors.accent }]}>{t('mobile.thread.copyBody')}</Text>
              </Pressable>
            </View>
          )}
          <AttachmentList attachments={detail.attachments} client={client} />
        </View>
      ) : null}
    </View>
  );
});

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
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [starred, setStarred] = useState<Record<string, boolean>>({});
  const [sheet, setSheet] = useState({ open: initialSheetOpen, remember: false, pending: false }); // 改分类面板的开关/记住规则/请求中
  const marked = useRef<Set<string>>(new Set());

  const query = useQuery({ queryKey: ['thread', threadId], enabled: client !== null, queryFn: () => (client ? client.getThread(threadId) : Promise.reject(new Error('client unavailable'))) });
  const messages = query.data?.messages ?? EMPTY;
  const latest = messages.length > 0 ? messages[messages.length - 1] : undefined;
  const latestId = latest?.message.id;
  const subject = messages[0]?.message.subject || t('mail.thread.noSubject');
  const isStarred = latestId ? (starred[latestId] ?? latest?.message.is_starred ?? false) : false;

  // 打开即标已读：每封只发一次，失败静默（列表下次刷新会纠正）。
  useEffect(() => {
    if (!client || messages.length === 0) return;
    const ids = messages.filter((detail) => !detail.message.is_read && !marked.current.has(detail.message.id)).map((detail) => detail.message.id);
    if (ids.length === 0) return;
    ids.forEach((id) => marked.current.add(id));
    void client.batchAction(ids, 'mark_read').catch(() => ids.forEach((id) => marked.current.delete(id)));
  }, [client, messages]);

  // 回复/转发入口：有原邮件 id 才可用；没接导航时保留「后续版本」提示。
  const compose = useCallback((mode: 'reply' | 'replyAll' | 'forward') => {
    if (!latestId) return;
    if (onCompose) onCompose(mode, latestId);
    else showSnackbar({ message: t(mode === 'forward' ? 'mobile.thread.forwardSoon' : 'mobile.thread.replySoon') });
  }, [latestId, onCompose]);

  const toggle = useCallback((id: string, expanded: boolean) => {
    if (!reduceMotion) LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setCollapsed((prev) => ({ ...prev, [id]: !expanded }));
  }, [reduceMotion]);

  const batch = useCallback(async (action: BatchActionType): Promise<boolean> => {
    if (!client || !latestId) return false;
    const ok = await client.batchAction([latestId], action).then(() => true, () => false);
    if (!ok) showSnackbar({ message: t('mail.inbox.actionFailed') });
    return ok;
  }, [client, latestId]);

  const toggleStar = useCallback(() => {
    if (!latestId) return;
    const next = !isStarred;
    setStarred((prev) => ({ ...prev, [latestId]: next }));
    void batch(next ? 'star' : 'unstar').then((ok) => { if (!ok) setStarred((prev) => ({ ...prev, [latestId]: !next })); });
  }, [batch, isStarred, latestId]);

  const archive = useCallback(() => {
    const folderId = latest?.message.folder_id;
    const undo = folderId && client && latestId ? () => void client.batchAction([latestId], 'move', folderId).catch(() => showSnackbar({ message: t('mail.inbox.actionFailed') })) : undefined;
    void batch('archive').then((ok) => {
      if (!ok) return;
      showSnackbar({ message: t('mobile.inbox.archived'), actionLabel: undo ? t('mobile.inbox.undo') : undefined, onAction: undo });
      if (!embedded) onBack?.();
    });
  }, [batch, client, embedded, latest, latestId, onBack]);

  const trash = useCallback(() => {
    void batch('trash').then((ok) => { if (!ok) return; showSnackbar({ message: t('mobile.thread.trashed') }); if (!embedded) onBack?.(); });
  }, [batch, embedded, onBack]);

  const pickTarget = useCallback(async (target: RecategorizeTarget) => {
    if (!client || !latest) return;
    setSheet((prev) => ({ ...prev, pending: true }));
    const label = t(`mail.recategorize.${target}`);
    const address = latest.message.from_address;
    try {
      const result = await client.recategorizeMessage(latest.message.id, { target, remember: sheet.remember });
      showSnackbar({ message: result.rule ? t('mail.recategorize.doneWithRule', { target: label, address }) : t('mail.recategorize.done', { target: label }) });
      setSheet({ open: false, remember: false, pending: false });
    } catch (cause) {
      const code = cause instanceof UnifoldApiError ? cause.code : '';
      showSnackbar({ message: code === 'NO_JUNK_FOLDER' ? t('mail.recategorize.noJunkFolder') : t('mobile.thread.recategorizeFailed') });
      setSheet((prev) => ({ ...prev, pending: false }));
    }
  }, [client, latest, sheet.remember]);

  const rememberLabel = t('mail.recategorize.remember', { address: latest?.message.from_address ?? '' });

  return (
    <View testID="thread-detail" style={[styles.screen, { backgroundColor: colors.background }]}>
      <View style={[styles.appBar, { backgroundColor: colors.surface, borderBottomColor: colors.outline, paddingTop: embedded ? space.sm : insets.top, paddingLeft: insets.left + space.xs, paddingRight: insets.right + space.xs }]}>
        {embedded ? null : (
          <Pressable testID="thread-back" accessibilityRole="button" accessibilityLabel={t('mobile.thread.back')} onPress={onBack} style={styles.iconButton}><ArrowLeft size={22} color={colors.text} /></Pressable>
        )}
        <Text numberOfLines={2} accessibilityRole="header" style={[typeScale.titleMedium, styles.subject, { color: colors.text }]}>{subject}</Text>
        <Pressable testID="thread-star" accessibilityRole="button" accessibilityLabel={isStarred ? t('mail.toolbar.unstar') : t('mail.toolbar.star')} accessibilityState={{ selected: isStarred, disabled: actionsDisabled }} disabled={actionsDisabled} onPress={toggleStar} style={[styles.iconButton, actionsDisabled && { opacity: 0.38 }]}>
          <Star size={22} color={isStarred ? colors.warning : colors.text} fill={isStarred ? colors.warning : 'transparent'} />
        </Pressable>
      </View>

      {query.isPending ? <View style={styles.state}><ActivityIndicator color={colors.accent} /></View> : query.isError ? (
        <View style={styles.state}>
          <Text style={[typeScale.bodyMedium, styles.stateText, { color: colors.textMuted }]}>{t('mail.thread.loadFailed')}</Text>
          <AppButton label={t('mail.thread.retry')} variant="outlined" onPress={() => void query.refetch()} />
        </View>
      ) : (
        <ScrollView testID="thread-scroll" contentContainerStyle={[styles.scroll, { paddingBottom: space.xl + insets.bottom }]}>
          {messages.length > 1 ? <Text style={[typeScale.labelSmall, { color: colors.textFaint }]}>{t('mobile.thread.historyFolded', { count: messages.length - 1 })}</Text> : null}
          {messages.map((detail) => {
            const id = detail.message.id;
            const expanded = collapsed[id] ?? id === latestId;
            return <ThreadEntry key={id} detail={detail} expanded={expanded} client={client} otpCategory={category === 'otp' && id === latestId} onToggle={() => toggle(id, expanded)} />;
          })}
        </ScrollView>
      )}

      <View style={[styles.quickBar, { backgroundColor: colors.surface, borderTopColor: colors.outline, paddingBottom: insets.bottom + space.xs, paddingLeft: insets.left, paddingRight: insets.right }]}>
        <QuickAction testID="thread-reply" label={t('compose.title.reply')} disabled={actionsDisabled} onPress={() => compose('reply')}><Reply size={22} color={colors.text} /></QuickAction>
        <QuickAction testID="thread-reply-all" label={t('compose.title.reply_all')} disabled={actionsDisabled} onPress={() => compose('replyAll')}><ReplyAll size={22} color={colors.text} /></QuickAction>
        <QuickAction testID="thread-forward" label={t('compose.title.forward')} disabled={actionsDisabled} onPress={() => compose('forward')}><Forward size={22} color={colors.text} /></QuickAction>
        <QuickAction testID="thread-recategorize" label={t('mail.recategorize.menuLabel')} disabled={actionsDisabled} onPress={() => setSheet((prev) => ({ ...prev, open: true }))}><Tag size={22} color={colors.text} /></QuickAction>
        <QuickAction testID="thread-archive" label={t('mail.toolbar.archive')} disabled={actionsDisabled} onPress={archive}><Archive size={22} color={colors.text} /></QuickAction>
        <QuickAction testID="thread-trash" label={t('mail.toolbar.trash')} disabled={actionsDisabled} onPress={trash}><Trash2 size={22} color={colors.destructive} /></QuickAction>
      </View>

      <Modal visible={sheet.open} transparent animationType={reduceMotion ? 'none' : 'slide'} statusBarTranslucent onRequestClose={() => setSheet((prev) => ({ ...prev, open: false }))}>
        <View style={styles.sheetRoot}>
          <SheetScrim testID="recategorize-scrim" accessibilityLabel={t('mobile.inbox.close')} onPress={() => setSheet((prev) => ({ ...prev, open: false }))} />
          {/* 面板内容区是不透明瓷面：磨砂感只靠顶部釉边 + float 投影 + 遮罩，底下的正文不透字。 */}
          <SheetSurface testID="recategorize-sheet" style={styles.sheet}>
            <View style={[styles.handle, { backgroundColor: colors.outline }]} />
            <Text accessibilityRole="header" style={[typeScale.titleMedium, styles.sheetTitle, { color: colors.text }]}>{t('mail.recategorize.menuLabel')}</Text>
            {TARGETS.map((target) => (
              <Pressable key={target} testID={`recategorize-${target}`} accessibilityRole="button" accessibilityLabel={t(`mail.recategorize.${target}`)} accessibilityState={{ disabled: sheet.pending }} disabled={sheet.pending} onPress={() => void pickTarget(target)} style={({ pressed }) => [styles.sheetRow, { backgroundColor: pressed ? colors.surfaceVariant : 'transparent' }]}>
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
  screen: { flex: 1 },
  appBar: { flexDirection: 'row', alignItems: 'center', gap: space.xs, paddingBottom: space.xs, borderBottomWidth: StyleSheet.hairlineWidth },
  iconButton: { width: MIN_TOUCH_SIZE, height: MIN_TOUCH_SIZE, alignItems: 'center', justifyContent: 'center', borderRadius: MIN_TOUCH_SIZE / 2 },
  subject: { flex: 1 },
  state: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.md, padding: space.xl },
  stateText: { textAlign: 'center' },
  scroll: { paddingHorizontal: space.lg, paddingTop: space.md, gap: space.sm },
  entry: { borderBottomWidth: StyleSheet.hairlineWidth },
  entryHead: { minHeight: MIN_TOUCH_SIZE, flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingVertical: space.sm },
  avatar: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  entryText: { flex: 1, gap: 2 },
  sender: { fontWeight: '600' },
  entryBody: { gap: space.md, paddingBottom: space.lg },
  plain: { gap: space.sm },
  textAction: { minHeight: MIN_TOUCH_SIZE, justifyContent: 'center' },
  quickBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-around', borderTopWidth: 1, paddingTop: space.xs },
  quickAction: { width: MIN_TOUCH_SIZE, height: MIN_TOUCH_SIZE, alignItems: 'center', justifyContent: 'center', borderRadius: MIN_TOUCH_SIZE / 2 },
  sheetRoot: { flex: 1, justifyContent: 'flex-end' },
  sheet: { paddingHorizontal: space.sm },
  handle: { alignSelf: 'center', width: 32, height: 4, borderRadius: 2 },
  sheetTitle: { paddingHorizontal: space.md, paddingVertical: space.sm },
  sheetRow: { minHeight: MIN_TOUCH_SIZE, justifyContent: 'center', paddingHorizontal: space.md, borderRadius: radius.control },
  rememberRow: { minHeight: MIN_TOUCH_SIZE, flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.md, paddingVertical: space.sm },
  rememberText: { flex: 1 },
});
