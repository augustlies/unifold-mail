/**
 * 归一（Unifold）安卓写信页（M9-T08）。
 *
 * 四种模式：新建 / 回复 / 全部回复 / 转发。回复与转发从原邮件带出收件人、`Re:`/`Fwd:`
 * 主题、`in_reply_to_message_id` 与纯文本引用；发件身份只列能发信的邮箱，回复默认用
 * 原信所在的收信邮箱（只收不发时回退到可发信邮箱）。
 *
 * 编辑停顿 1.2s 自动幂等保存草稿（带 `id` 更新同一份），顶栏显示保存状态；发送走
 * `client.sendMessage`（后端统一发信 + 已发送去重），成功后 Snackbar 提示并返回。
 * 有未发出改动时拦截系统返回（原生堆栈 `beforeRemove`），弹出「保存 / 放弃 / 继续编辑」。
 */
import { useQuery } from '@tanstack/react-query';
import { ChevronDown, FileText, Send, X } from 'lucide-react-native';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { UnifoldApiError, type Account, type DraftRequest, type MessageDetail, type SendMessageRequest, type UnifoldClient } from '@unifold/shared';

import { useAuthStore } from '../auth/authStore';
import { ProviderAvatar } from '../components/BrandMark';
import { RecipientField } from '../components/RecipientField';
import { SenderIdentityPicker, sendableAccounts } from '../components/SenderIdentityPicker';
import { showSnackbar } from '../components/SnackbarHost';
import { AddressText } from '../components/ui/AddressText';
import { AppButton, AppInput } from '../components/ui/Primitives';
import { DialogSurface, SheetScrim } from '../components/ui/Surfaces';
import { t } from '../i18n/mobileI18n';
import { useTheme } from '../theme/ThemeProvider';
import { MIN_TOUCH_SIZE, radius, space } from '../theme/tokens';
import { typeScale } from '../theme/typography';

/** 写信模式：新建、回复、全部回复、转发。 */
export type ComposeMode = 'new' | 'reply' | 'replyAll' | 'forward';

/** 草稿自动保存的停顿间隔（毫秒）。 */
export const COMPOSE_DRAFT_DEBOUNCE_MS = 1200;
/** 顶栏高度（M3 top app bar 56dp，不含状态栏安全区）。 */
const APP_BAR_MIN_HEIGHT = 56;
/** M3 禁用态不透明度（38%）。 */
const DISABLED_OPACITY = 0.38;

const EMPTY_ACCOUNTS: Account[] = [];
const TITLES = { new: 'compose.title.new', reply: 'compose.title.reply', replyAll: 'compose.title.reply_all', forward: 'compose.title.forward' } as const;
const pad = (n: number) => String(n).padStart(2, '0');
const clock = () => `${pad(new Date().getHours())}:${pad(new Date().getMinutes())}`;

/** 主题加前缀（已带 `Re:`/`Fwd:` 就不重复加）。 */
const prefixed = (subject: string, prefix: 'Re' | 'Fwd') => (prefix === 'Re' ? /^re\s*:/i : /^fwd?\s*:/i).test(subject.trim()) ? subject.trim() : `${prefix}: ${subject.trim()}`;
/** `to_json` / `cc_json` 是 JSON 数组字符串，解析失败按空处理。 */
const addresses = (json: string): string[] => { try { const list = JSON.parse(json) as { address?: string }[]; return Array.isArray(list) ? list.map((item) => item.address ?? '').filter(Boolean) : []; } catch { return []; } };
/** 去重（忽略大小写）并丢掉空地址。 */
const unique = (list: string[]): string[] => { const seen = new Set<string>(); return list.filter((address) => { const key = address.trim().toLowerCase(); if (!key || seen.has(key)) return false; seen.add(key); return true; }); };
/** 引用头的时间 `YYYY-MM-DD HH:mm`（秒/毫秒都兼容）。 */
const stamp = (value: number) => { if (!value) return ''; const d = new Date(value > 1e11 ? value : value * 1000); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
/** 纯文本引用块：`—— 原始邮件 ——` + 发件人/时间/主题 + 正文。 */
function quoted(detail: MessageDetail): string {
  const m = detail.message;
  const sender = m.from_name ? `${m.from_name} <${m.from_address}>` : m.from_address;
  return [t('mobile.compose.quoteHeader'), `${t('compose.from')}: ${sender}`, `${t('mobile.compose.quoteDate')}: ${stamp(m.sent_at || m.received_at)}`, `${t('compose.subject')}: ${m.subject}`, '', detail.body_plain].join('\n');
}
/** 原生堆栈导航的最小接口：只用到返回拦截（测试与预览可传假对象）。 */
export interface ComposeBackGuard {
  addListener(event: 'beforeRemove', listener: (event: { preventDefault: () => void }) => void): () => void;
}

export interface ComposeScreenProps {
  mode: ComposeMode;
  /** 回复/转发时的原邮件 id。 */
  messageId?: string;
  /** 缺省用登录状态机里的客户端（测试与预览可注入）。 */
  client?: UnifoldClient | null;
  onClose: () => void;
  /** 首帧聚焦（预览截图用）：`to` 收件人、`body` 正文。 */
  initialFocus?: 'to' | 'body';
  /** 首帧就展开发件身份面板（预览截图用）。 */
  initialSenderOpen?: boolean;
  /** 原生堆栈的导航对象，用于拦截系统返回；缺省不拦截（测试与预览）。 */
  backGuard?: ComposeBackGuard;
}

export function ComposeScreen({ mode, messageId, client: injected, onClose, initialFocus, initialSenderOpen = false, backGuard }: ComposeScreenProps) {
  const { colors, reduceMotion } = useTheme();
  const insets = useSafeAreaInsets();
  const storeClient = useAuthStore((state) => state.client);
  const client = injected === undefined ? storeClient : injected;
  const accountsQuery = useQuery({ queryKey: ['accounts'], enabled: client !== null, queryFn: async () => (client ? (await client.listAccounts()).accounts : EMPTY_ACCOUNTS) });
  const accounts = accountsQuery.data ?? EMPTY_ACCOUNTS;
  const sendable = useMemo(() => sendableAccounts(accounts), [accounts]);
  const original = useQuery({ queryKey: ['message', messageId], enabled: client !== null && mode !== 'new' && Boolean(messageId), queryFn: () => (client && messageId ? client.getMessage(messageId) : Promise.reject(new Error('message unavailable'))) });

  const [accountId, setAccountId] = useState<string | null>(null);
  const [to, setTo] = useState<string[]>([]);
  const [cc, setCc] = useState<string[]>([]);
  const [bcc, setBcc] = useState<string[]>([]);
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [senderOpen, setSenderOpen] = useState(initialSenderOpen);
  const [exitOpen, setExitOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [seed, setSeed] = useState<string | null>(null);
  const draftId = useRef<string | null>(null);
  const savedSignature = useRef('');
  const dirtyRef = useRef(false);
  const sentRef = useRef(false);
  const seeded = useRef(false);

  const signature = JSON.stringify([accountId, to, cc, bcc, subject, body]);
  const dirty = seed !== null && signature !== seed;
  useLayoutEffect(() => { dirtyRef.current = dirty && !sentRef.current; }, [dirty]);

  // 首屏只初始化一次：身份、收件人、主题与引用正文都从原邮件推出来。
  useEffect(() => {
    if (seeded.current || accountsQuery.data === undefined) return;
    if (mode !== 'new' && !original.data) return;
    seeded.current = true;
    const detail = original.data;
    const preferred = detail?.message.account_id ?? null;
    const next = sendable.some((account) => account.id === preferred) ? preferred : sendable[0]?.id ?? null;
    setAccountId(next);
    if (!detail) { setSeed(JSON.stringify([next, [], [], [], '', ''])); return; }
    const m = detail.message;
    const self = (accounts.find((account) => account.id === m.account_id)?.email_address ?? '').toLowerCase();
    const others = (list: string[]) => unique(list.filter((address) => address.toLowerCase() !== self));
    const nextTo = mode === 'forward' ? [] : mode === 'replyAll' ? others([m.from_address, ...addresses(m.to_json)]) : unique([m.from_address]);
    const nextCc = mode === 'replyAll' ? others(addresses(m.cc_json)).filter((address) => !nextTo.some((item) => item.toLowerCase() === address.toLowerCase())) : [];
    const nextSubject = prefixed(m.subject, mode === 'forward' ? 'Fwd' : 'Re');
    const nextBody = `\n\n${quoted(detail)}\n`;
    setTo(nextTo); setCc(nextCc); setSubject(nextSubject); setBody(nextBody);
    setSeed(JSON.stringify([next, nextTo, nextCc, [], nextSubject, nextBody]));
  }, [accounts, accountsQuery.data, mode, original.data, sendable]);

  const persistDraft = useCallback(async (): Promise<boolean> => {
    if (!client || !accountId) return false;
    const request: DraftRequest = { ...(draftId.current ? { id: draftId.current } : {}), account_id: accountId, in_reply_to_message_id: original.data?.message.id ?? '', to, cc, bcc, subject, body_text: body };
    setSaving(true);
    try {
      const draft = await client.saveDraft(request);
      draftId.current = draft.id;
      savedSignature.current = signature;
      setSavedAt(clock());
      return true;
    } catch { return false; } finally { setSaving(false); }
  }, [accountId, bcc, body, cc, client, original.data, signature, subject, to]);

  // 停顿自动保存：内容没变或还没初始化完就不发请求。
  useEffect(() => {
    if (!client || !accountId || seed === null || signature === seed || signature === savedSignature.current) return undefined;
    const timer = setTimeout(() => { void persistDraft(); }, COMPOSE_DRAFT_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [accountId, client, persistDraft, seed, signature]);

  // 系统返回（含预测性返回手势）：有未发出改动就拦下来问一句，没改动直接放行。
  useEffect(() => {
    if (!backGuard) return undefined;
    return backGuard.addListener('beforeRemove', (event) => { if (!dirtyRef.current) return; event.preventDefault(); setExitOpen(true); });
  }, [backGuard]);

  const send = useCallback(async () => {
    if (!client || !accountId || sending) return;
    if (to.length === 0) { showSnackbar({ message: t('compose.recipientRequired') }); return; }
    setSending(true);
    const request: SendMessageRequest = {
      account_id: accountId, to, subject, body_text: body,
      ...(draftId.current ? { draft_id: draftId.current } : {}),
      ...(cc.length > 0 ? { cc } : {}), ...(bcc.length > 0 ? { bcc } : {}),
      ...(mode !== 'new' && original.data ? { in_reply_to_message_id: original.data.message.id } : {}),
      ...(mode === 'forward' && original.data ? { forward_of_message_id: original.data.message.id } : {}),
    };
    try {
      await client.sendMessage(request);
      sentRef.current = true;
      dirtyRef.current = false;
      showSnackbar({ message: t('compose.sent') });
      onClose();
    } catch (cause) {
      const code = cause instanceof UnifoldApiError ? cause.code : '';
      showSnackbar({ message: code === 'ERR_ACCOUNT_RECEIVE_ONLY' ? t('compose.fromFallback') : t('compose.sendFailed') });
    } finally { setSending(false); }
  }, [accountId, bcc, body, cc, client, mode, onClose, original.data, sending, subject, to]);

  const saveDraftNow = useCallback(async () => {
    const ok = await persistDraft();
    showSnackbar({ message: ok ? t('compose.draftSavedAt', { time: clock() }) : t('mobile.compose.saveFailed') });
  }, [persistDraft]);

  // 关闭：有改动先问「保存 / 放弃 / 继续编辑」，没改动直接走。
  const requestClose = () => { if (dirty) setExitOpen(true); else onClose(); };
  const discard = () => {
    setExitOpen(false);
    if (client && draftId.current) void client.deleteDraft(draftId.current).catch(() => {});
    draftId.current = null;
    dirtyRef.current = false;
    onClose();
  };
  const saveAndClose = async () => {
    setExitOpen(false);
    if (!(await persistDraft())) { showSnackbar({ message: t('mobile.compose.saveFailed') }); return; }
    dirtyRef.current = false;
    onClose();
  };

  if (mode !== 'new' && (original.isPending || original.isError)) {
    return (
      <View style={[styles.centered, { backgroundColor: colors.background, paddingTop: insets.top }]}>
        {original.isPending ? <ActivityIndicator color={colors.accent} /> : <Text style={[typeScale.bodyMedium, styles.centeredText, { color: colors.textMuted }]}>{t('mobile.compose.loadFailed')}</Text>}
        {original.isPending ? <Text style={[typeScale.bodyMedium, styles.centeredText, { color: colors.textMuted }]}>{t('mobile.compose.loadingOriginal')}</Text> : <AppButton label={t('mail.thread.retry')} variant="tonal" onPress={() => void original.refetch()} />}
      </View>
    );
  }

  const selected = sendable.find((account) => account.id === accountId) ?? null;
  const canSend = Boolean(client && selected && to.length > 0 && !sending);
  const status = saving ? t('compose.saving') : savedAt ? t('compose.draftSavedAt', { time: savedAt }) : ' ';
  return (
    <View testID="compose-screen" style={[styles.screen, { backgroundColor: colors.background }]}>
      <View testID="compose-appbar" style={[styles.appBar, { backgroundColor: colors.surface, borderBottomColor: colors.outline, paddingTop: insets.top, paddingLeft: insets.left + space.xs, paddingRight: insets.right + space.md, minHeight: APP_BAR_MIN_HEIGHT + insets.top }]}>
        <Pressable testID="compose-close" accessibilityRole="button" accessibilityLabel={t('compose.close')} onPress={requestClose} style={styles.iconButton}><X size={22} color={colors.text} /></Pressable>
        <View style={styles.appBarText}>
          <Text accessibilityRole="header" numberOfLines={1} style={[typeScale.titleMedium, { color: colors.text }]}>{t(TITLES[mode])}</Text>
          <Text numberOfLines={1} accessibilityLiveRegion="polite" style={[typeScale.labelSmall, { color: colors.textFaint }]}>{status}</Text>
        </View>
        <Pressable testID="compose-save" accessibilityRole="button" accessibilityLabel={t('mobile.compose.saveDraft')} onPress={() => void saveDraftNow()} style={styles.iconButton}><FileText size={20} color={colors.text} /></Pressable>
        <Pressable testID="compose-send" accessibilityRole="button" accessibilityLabel={t('compose.send')} accessibilityState={{ disabled: !canSend, busy: sending }} disabled={!canSend} onPress={() => void send()} hitSlop={{ top: space.xs, bottom: space.xs }} style={({ pressed }) => [styles.sendButton, { backgroundColor: colors.primary, opacity: !canSend ? DISABLED_OPACITY : pressed ? 0.85 : 1 }]}>
          {sending ? <ActivityIndicator size="small" color={colors.onPrimary} /> : <Send size={16} color={colors.onPrimary} />}
          <Text style={[typeScale.labelLarge, { color: colors.onPrimary }]}>{t('compose.send')}</Text>
        </Pressable>
      </View>

      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView style={styles.flex} contentContainerStyle={[styles.form, { paddingBottom: insets.bottom + space.xl }]} keyboardShouldPersistTaps="handled">
          <Pressable testID="compose-sender" accessibilityRole="button" accessibilityLabel={t('mobile.compose.changeSender')} onPress={() => setSenderOpen(true)} style={({ pressed }) => [styles.senderRow, { borderBottomColor: colors.outline, opacity: pressed ? 0.7 : 1 }]}>
            {selected ? <ProviderAvatar email={selected.email_address} size={28} /> : null}
            <View style={styles.flex}>
              <Text style={[typeScale.labelSmall, { color: colors.textFaint }]}>{t('compose.from')}</Text>
              {selected ? (
                <AddressText address={selected.email_address} style={[typeScale.bodyLarge, { color: colors.text }]} />
              ) : (
                <Text numberOfLines={1} style={[typeScale.bodyLarge, { color: colors.text }]}>{t('compose.noSendable')}</Text>
              )}
            </View>
            <ChevronDown size={20} color={colors.textMuted} />
          </Pressable>
          <RecipientField testID="compose-to" label={t('compose.to')} value={to} onChange={setTo} client={client} autoFocus={initialFocus === 'to'} />
          <RecipientField testID="compose-cc" label={t('compose.cc')} value={cc} onChange={setCc} client={client} />
          <RecipientField testID="compose-bcc" label={t('compose.bcc')} value={bcc} onChange={setBcc} client={client} />
          <AppInput label={t('compose.subject')} value={subject} onChangeText={setSubject} placeholder={t('compose.subject')} testID="compose-subject" containerStyle={styles.field} />
          <View style={styles.field}>
            <Text style={[typeScale.labelMedium, { color: colors.textMuted }]}>{t('compose.body')}</Text>
            <TextInput testID="compose-body" accessibilityLabel={t('compose.body')} value={body} onChangeText={setBody} placeholder={t('mobile.compose.bodyPlaceholder')} placeholderTextColor={colors.textFaint} multiline textAlignVertical="top" autoFocus={initialFocus === 'body'} style={[typeScale.bodyLarge, styles.bodyInput, { color: colors.text, borderColor: colors.inputBorder, backgroundColor: colors.reading }]} />
          </View>
        </ScrollView>
      </KeyboardAvoidingView>

      <SenderIdentityPicker visible={senderOpen} accounts={accounts} selectedId={accountId} onSelect={(account) => { setAccountId(account.id); setSenderOpen(false); }} onClose={() => setSenderOpen(false)} />

      <Modal visible={exitOpen} transparent animationType={reduceMotion ? 'none' : 'fade'} onRequestClose={() => setExitOpen(false)}>
        <View style={styles.dialogRoot}>
          <SheetScrim accessibilityLabel={t('mobile.compose.keepEditing')} onPress={() => setExitOpen(false)} />
          <DialogSurface testID="compose-exit-dialog" style={styles.dialog}>
            <Text accessibilityRole="header" style={[typeScale.titleMedium, { color: colors.text }]}>{t('mobile.compose.exitTitle')}</Text>
            <Text style={[typeScale.bodyMedium, { color: colors.textMuted }]}>{t('mobile.compose.exitBody')}</Text>
            <View style={styles.dialogActions}>
              <AppButton label={t('mobile.compose.keepEditing')} variant="text" onPress={() => setExitOpen(false)} />
              <AppButton label={t('mobile.compose.discard')} variant="text" onPress={discard} />
              <AppButton label={t('mobile.compose.saveDraft')} onPress={() => void saveAndClose()} />
            </View>
          </DialogSurface>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  flex: { flex: 1 },
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: space.lg },
  centeredText: { marginTop: space.sm, marginBottom: space.md, textAlign: 'center' },
  appBar: { flexDirection: 'row', alignItems: 'center', gap: space.xs, borderBottomWidth: 1 },
  appBarText: { flex: 1, justifyContent: 'center', paddingHorizontal: space.xs },
  iconButton: { width: MIN_TOUCH_SIZE, height: MIN_TOUCH_SIZE, alignItems: 'center', justifyContent: 'center' },
  sendButton: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.xs, height: 40, minWidth: 64, paddingHorizontal: space.md, borderRadius: radius.control },
  form: { gap: space.md, paddingHorizontal: space.lg, paddingTop: space.sm },
  senderRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: MIN_TOUCH_SIZE + space.xs, borderBottomWidth: 1 },
  field: { gap: space.xs },
  bodyInput: { minHeight: 240, borderWidth: 1, borderRadius: radius.card, paddingHorizontal: space.md, paddingVertical: space.sm },
  dialogRoot: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: space.lg },
  dialog: { width: '100%', maxWidth: 420, gap: space.sm, padding: space.lg },
  dialogActions: { alignItems: 'flex-end', gap: space.xs, marginTop: space.xs },
});
