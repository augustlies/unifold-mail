import { useQuery, useQueryClient } from '@tanstack/react-query';
import { usePreventRemove, useNavigation } from '@react-navigation/native';
import { ChevronDown, FileText, Send, X } from 'lucide-react-native';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { UnifoldApiError, type Account, type DraftRequest, type SendMessageRequest, type UnifoldClient } from '@unifold/shared';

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
import { sanitizedHtmlText } from './composeHtmlText';

export const COMPOSE_DRAFT_DEBOUNCE_MS = 1200;
const APP_BAR_MIN_HEIGHT = 56;
const DISABLED_OPACITY = 0.38;
const EMPTY_ACCOUNTS: Account[] = [];
const TITLES = { new: 'compose.title.new', reply: 'compose.title.reply', replyAll: 'compose.title.reply_all', forward: 'compose.title.forward' } as const;
const pad = (value: number) => String(value).padStart(2, '0');
const clock = () => `${pad(new Date().getHours())}:${pad(new Date().getMinutes())}`;

export { type ComposeMode } from './composeDomain';
import { type ComposeMode, addresses, parseAddresses, prefixed, quoted, unique, validAddress } from './composeDomain';
/** 原生堆栈导航的最小接口：只用到返回拦截（测试与预览可传假对象）。 */
export interface ComposeScreenProps {
  mode: ComposeMode;
  /** 回复/转发时的原邮件 id。 */
  messageId?: string;
  draftId?: string;
  /** 缺省用登录状态机里的客户端（测试与预览可注入）。 */
  client?: UnifoldClient | null;
  onClose: () => void;
  /** 首帧聚焦（预览截图用）：`to` 收件人、`body` 正文。 */
  initialFocus?: 'to' | 'body';
  /** 首帧就展开发件身份面板（预览截图用）。 */
  initialSenderOpen?: boolean;
}

export function ComposeScreen({ mode, messageId, draftId: restoredDraftId, client: injected, onClose, initialFocus, initialSenderOpen = false }: ComposeScreenProps) {
  const { colors, reduceMotion } = useTheme();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation();
  const queryClient = useQueryClient();
  const storeClient = useAuthStore((state) => state.client);
  const client = injected === undefined ? storeClient : injected;
  const accountsQuery = useQuery({ queryKey: ['accounts'], enabled: client !== null, queryFn: async () => (client ? (await client.listAccounts()).accounts : EMPTY_ACCOUNTS) });
  const accounts = accountsQuery.data ?? EMPTY_ACCOUNTS;
  const sendable = useMemo(() => sendableAccounts(accounts), [accounts]);
  const original = useQuery({ queryKey: ['message', messageId], enabled: client !== null && mode !== 'new' && Boolean(messageId), queryFn: () => (client && messageId ? client.getMessage(messageId) : Promise.reject(new Error('message unavailable'))) });
  const existingDraft = useQuery({ queryKey: ['draft', restoredDraftId], enabled: client !== null && Boolean(restoredDraftId), queryFn: async () => (await client!.listDrafts()).drafts.find((draft) => draft.id === restoredDraftId) ?? null });

  const [accountId, setAccountId] = useState<string | null>(null);
  const [to, setTo] = useState<string[]>([]);
  const [cc, setCc] = useState<string[]>([]);
  const [bcc, setBcc] = useState<string[]>([]);
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [senderOpen, setSenderOpen] = useState(initialSenderOpen);
  const [exitOpen, setExitOpen] = useState(false);
  const [allowRemove, setAllowRemove] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [saveFailed, setSaveFailed] = useState(false);
  const [sending, setSending] = useState(false);
  const [seed, setSeed] = useState<string | null>(null);
  const replyId = useRef('');
  const exiting = useRef(false);
  const [exitBusy, setExitBusy] = useState(false);
  const [recipientPending, setRecipientPending] = useState(false);
  const draftId = useRef<string | null>(null);
  const savedSignature = useRef('');
  const dirtyRef = useRef(false);
  const sentRef = useRef(false);
  const sendingRef = useRef(false);
  const seeded = useRef(false);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveChain = useRef(Promise.resolve());
  const saveVersion = useRef(0);
  const disposed = useRef(false);
  const submitRecipients = useRef<Record<'to' | 'cc' | 'bcc', (((commitInput?: boolean) => { valid: boolean; values: string[]; pending?: boolean }) | undefined)>>({ to: undefined, cc: undefined, bcc: undefined });
  const pendingNavigationAction = useRef<unknown>(null);
  const observedSignature = useRef('');

  const signature = JSON.stringify([accountId, to, cc, bcc, subject, body]);
  const dirty = seed !== null && signature !== seed;
  useLayoutEffect(() => { dirtyRef.current = dirty && !sentRef.current; }, [dirty]);
  useLayoutEffect(() => {
    if (seed === null || observedSignature.current === signature) return;
    observedSignature.current = signature;
    if (signature !== seed) { saveVersion.current += 1; setSavedAt(null); setSaveFailed(false); }
  }, [seed, signature]);
  usePreventRemove((dirty || recipientPending) && !sending && !allowRemove, ({ data }) => { pendingNavigationAction.current = data.action; setExitOpen(true); });
  useEffect(() => {
    if (!allowRemove || !pendingNavigationAction.current) return;
    const action = pendingNavigationAction.current;
    pendingNavigationAction.current = null;
    navigation.dispatch(action as never);
  }, [allowRemove, navigation]);

  useEffect(() => {
    if (seeded.current || accountsQuery.data === undefined) return;
    if (mode !== 'new' && !original.data) return;
    if (restoredDraftId && existingDraft.data === undefined) return;
    seeded.current = true;
    const detail = original.data;
    const draft = existingDraft.data;
    if (draft) { replyId.current = draft.in_reply_to_message_id; draftId.current = draft.id; setAccountId(draft.account_id); setTo(draft.to); setCc(draft.cc); setBcc(draft.bcc); setSubject(draft.subject); setBody(draft.body_text || sanitizedHtmlText(draft.body_html || '')); setSeed(JSON.stringify([draft.account_id, draft.to, draft.cc, draft.bcc, draft.subject, draft.body_text || sanitizedHtmlText(draft.body_html || '')])); return; }
    const preferred = detail?.message.account_id ?? null;
    const next = sendable.some((account) => account.id === preferred) ? preferred : sendable[0]?.id ?? null;
    setAccountId(next);
    if (!detail) { setSeed(JSON.stringify([next, [], [], [], '', ''])); return; }
    replyId.current = mode === 'forward' ? '' : detail.message.id;
    const m = detail.message;
    const own = new Set(accounts.map((account) => account.email_address.toLowerCase()));
    const others = (list: string[]) => unique(list.filter((address) => !own.has(address.toLowerCase())));
    const replyTo = parseAddresses(m.reply_to_json || '[]');
    const nextTo = mode === 'forward' ? [] : mode === 'replyAll' ? others([...(replyTo.length ? replyTo : [m.from_address]), ...addresses(m.to_json)]) : others(replyTo.length ? replyTo : [m.from_address]);
    const nextCc = mode === 'replyAll' ? others(addresses(m.cc_json)).filter((address) => !nextTo.some((item) => item.toLowerCase() === address.toLowerCase())) : [];
    const nextSubject = prefixed(m.subject, mode === 'forward' ? 'Fwd' : 'Re');
    const nextBody = `\n\n${quoted(detail)}\n`;
    setTo(nextTo); setCc(nextCc); setSubject(nextSubject); setBody(nextBody);
    setSeed(JSON.stringify([next, nextTo, nextCc, [], nextSubject, nextBody]));
  }, [accounts, accountsQuery.data, existingDraft.data, restoredDraftId, mode, original.data, sendable]);

  const persistDraft = useCallback(async (recipients = { to, cc, bcc }): Promise<boolean> => {
    if (!client || !accountId || seed === null || exiting.current || sendingRef.current) return false;
    const version = ++saveVersion.current;
    const request: DraftRequest = { account_id: accountId, in_reply_to_message_id: replyId.current, ...recipients, subject, body_text: body };
    const run = async () => {
      if (disposed.current || sentRef.current) { setSaving(false); return false; }
      setSaving(true);
      try {
        const draft = await client.saveDraft({ ...request, ...(draftId.current ? { id: draftId.current } : {}) });
        draftId.current = draft.id;
        if (disposed.current || sentRef.current) return true;
        if (version === saveVersion.current) { savedSignature.current = signature; setSavedAt(clock()); setSaveFailed(false); }
        return true;
      } catch { if (version === saveVersion.current) { setSavedAt(null); setSaveFailed(true); } return false; } finally { setSaving(false); }
    };
    const result = saveChain.current.then(run, run); saveChain.current = result.then(() => undefined, () => undefined); return result;
  }, [accountId, bcc, body, cc, client, original.data, signature, subject, to, seed]);

  // 停顿自动保存：内容没变或还没初始化完就不发请求。
  useEffect(() => {
    if (!client || !accountId || seed === null || signature === seed || signature === savedSignature.current) return undefined;
    const timer = setTimeout(() => {
      saveTimer.current = null;
      if (sendingRef.current || exiting.current) return;
      const submitted = Object.values(submitRecipients.current).map((submit) => submit?.());
      const pending = submitted.some((value) => value?.pending);
      setRecipientPending(pending);
      if (pending || submitted.some((value) => value && !value.valid)) { setSavedAt(null); return; }
      void persistDraft({ to: submitted[0]?.values ?? to, cc: submitted[1]?.values ?? cc, bcc: submitted[2]?.values ?? bcc });
    }, COMPOSE_DRAFT_DEBOUNCE_MS);
    saveTimer.current = timer;
    return () => { clearTimeout(timer); if (saveTimer.current === timer) saveTimer.current = null; };
  }, [accountId, client, persistDraft, seed, signature, sending]);

  useEffect(() => () => { disposed.current = true; saveVersion.current += 1; }, []);

  const send = useCallback(async () => {
    if (!client || !accountId || sendingRef.current || exiting.current || seed === null) return;
    const submitted = { to: submitRecipients.current.to?.(true), cc: submitRecipients.current.cc?.(true), bcc: submitRecipients.current.bcc?.(true) };
    const final = { to: unique(submitted.to?.values ?? to), cc: unique(submitted.cc?.values ?? cc), bcc: unique(submitted.bcc?.values ?? bcc) };
    if (final.to.length === 0 || [submitted.to, submitted.cc, submitted.bcc].some((result) => result && !result.valid) || [...final.to, ...final.cc, ...final.bcc].some((value) => !validAddress(value))) { showSnackbar({ message: t('mobile.compose.recipientInvalid', { value: 'To/Cc/Bcc' }) }); return; }
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = null;
    sendingRef.current = true;
    setSending(true);
    setRecipientPending(false);
    await saveChain.current;
    const request: SendMessageRequest = {
      account_id: accountId, to: final.to, subject, body_text: body,
      ...(draftId.current ? { draft_id: draftId.current } : {}),
      ...(final.cc.length > 0 ? { cc: final.cc } : {}), ...(final.bcc.length > 0 ? { bcc: final.bcc } : {}),
      ...(replyId.current ? { in_reply_to_message_id: replyId.current } : {}),
      ...(mode === 'forward' && original.data ? { forward_of_message_id: original.data.message.id } : {}),
    };
    try {
      await client.sendMessage(request);
      void queryClient.invalidateQueries({ queryKey: ['app-drafts'] });
      sentRef.current = true;
      disposed.current = true;
      dirtyRef.current = false;
      showSnackbar({ message: t('compose.sent') });
      onClose();
    } catch (cause) {
      const code = cause instanceof UnifoldApiError ? cause.code : '';
      showSnackbar({ message: code === 'ERR_ACCOUNT_RECEIVE_ONLY' ? t('compose.fromFallback') : t('compose.sendFailed') });
    } finally { sendingRef.current = false; setSending(false); }
  }, [accountId, bcc, body, cc, client, mode, onClose, original.data, sending, subject, to]);

  const saveDraftNow = useCallback(async () => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = null;
    if (sendingRef.current || exiting.current || seed === null) return;
    const submitted = { to: submitRecipients.current.to?.(true), cc: submitRecipients.current.cc?.(true), bcc: submitRecipients.current.bcc?.(true) };
    const recipients = { to: submitted.to?.values ?? to, cc: submitted.cc?.values ?? cc, bcc: submitted.bcc?.values ?? bcc };
    const invalid = [submitted.to, submitted.cc, submitted.bcc].some((result) => result && !result.valid);
    if (invalid) { showSnackbar({ message: t('mobile.compose.recipientInvalid', { value: 'To/Cc/Bcc' }) }); return; }
    const ok = await persistDraft(recipients);
    showSnackbar({ message: ok ? t('compose.draftSavedAt', { time: clock() }) : t('mobile.compose.saveFailed') });
  }, [bcc, cc, persistDraft, to]);

  // 关闭：有改动先问「保存 / 放弃 / 继续编辑」，没改动直接走。
  const requestClose = () => { if (sendingRef.current || exiting.current || seed === null) return; if (dirty || recipientPending) setExitOpen(true); else onClose(); };
  const discard = async () => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = null;
    if (exiting.current || sendingRef.current) return;
    exiting.current = true; setExitBusy(true);
    await saveChain.current;
    try { if (client && draftId.current) await client.deleteDraft(draftId.current); }
    catch { exiting.current = false; setExitBusy(false); showSnackbar({ message: t('mobile.compose.deleteFailed') }); return; }
    disposed.current = true; saveVersion.current += 1;
    void queryClient.invalidateQueries({ queryKey: ['app-drafts'] });
    draftId.current = null;
    dirtyRef.current = false;
    setSeed(signature);
    pendingNavigationAction.current ??= { type: 'GO_BACK' };
    setAllowRemove(true);
  };
  const saveAndClose = async () => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = null;
    if (exiting.current || sendingRef.current) return;
    setExitBusy(true);
    const submitted = { to: submitRecipients.current.to?.(true), cc: submitRecipients.current.cc?.(true), bcc: submitRecipients.current.bcc?.(true) };
    if ([submitted.to, submitted.cc, submitted.bcc].some((result) => result && !result.valid)) { showSnackbar({ message: t('mobile.compose.recipientInvalid', { value: 'To/Cc/Bcc' }) }); setExitBusy(false); setExitOpen(true); return; }
    const recipients = { to: submitted.to?.values ?? to, cc: submitted.cc?.values ?? cc, bcc: submitted.bcc?.values ?? bcc };
    const savingExit = persistDraft(recipients); exiting.current = true;
    if (!(await savingExit)) { showSnackbar({ message: t('mobile.compose.saveFailed') }); exiting.current = false; setExitBusy(false); setExitOpen(true); return; }
    dirtyRef.current = false;
    setSeed(signature);
    pendingNavigationAction.current ??= { type: 'GO_BACK' };
    setAllowRemove(true);
  };

  if (mode !== 'new' && (original.isPending || original.isError)) {
    return (
      <View style={[styles.centered, { backgroundColor: colors.background, paddingTop: insets.top }]}>
        {original.isPending ? <ActivityIndicator color={colors.accent} /> : <Text style={[typeScale.bodyMedium, styles.centeredText, { color: colors.textMuted }]}>{t('mobile.compose.loadFailed')}</Text>}
        {original.isPending ? <Text style={[typeScale.bodyMedium, styles.centeredText, { color: colors.textMuted }]}>{t('mobile.compose.loadingOriginal')}</Text> : <AppButton label={t('mail.thread.retry')} variant="tonal" onPress={() => void original.refetch()} />}
      </View>
    );
  }

  if (accountsQuery.isError) return <View style={[styles.centered, { backgroundColor: colors.background, paddingTop: insets.top }]}><Text style={[typeScale.bodyMedium, styles.centeredText, { color: colors.textMuted }]}>{t('mobile.compose.accountsFailed')}</Text><AppButton label={t('mail.thread.retry')} variant="tonal" onPress={() => void accountsQuery.refetch()} /></View>;
  if (accountsQuery.isPending || seed === null) return <View style={[styles.centered, { backgroundColor: colors.background, paddingTop: insets.top }]}><ActivityIndicator color={colors.accent} /><Text style={[typeScale.bodyMedium, styles.centeredText, { color: colors.textMuted }]}>{t('mobile.compose.initializing')}</Text></View>;

  const selected = sendable.find((account) => account.id === accountId) ?? null;
  const canSend = Boolean(client && selected && (to.length > 0 || recipientPending) && !sending && !exitBusy);
  const status = recipientPending ? t('mobile.compose.recipientsUnsaved') : saving ? t('compose.saving') : saveFailed ? t('mobile.compose.saveFailed') : savedAt ? t('compose.draftSavedAt', { time: savedAt }) : ' ';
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

      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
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
          <RecipientField testID="compose-to" label={t('compose.to')} value={to} onChange={setTo} client={client} autoFocus={initialFocus === 'to'} disabled={sending || exitBusy} onPendingChange={() => { setSavedAt(null); setRecipientPending(true); saveVersion.current += 1; }} onRegisterSubmit={(submit) => { submitRecipients.current.to = submit; }} />
          <RecipientField testID="compose-cc" label={t('compose.cc')} value={cc} onChange={setCc} client={client} disabled={sending || exitBusy} onPendingChange={() => { setSavedAt(null); setRecipientPending(true); saveVersion.current += 1; }} onRegisterSubmit={(submit) => { submitRecipients.current.cc = submit; }} />
          <RecipientField testID="compose-bcc" label={t('compose.bcc')} value={bcc} onChange={setBcc} client={client} disabled={sending || exitBusy} onPendingChange={() => { setSavedAt(null); setRecipientPending(true); saveVersion.current += 1; }} onRegisterSubmit={(submit) => { submitRecipients.current.bcc = submit; }} />
          <AppInput label={t('compose.subject')} value={subject} onChangeText={setSubject} editable={!sending && !exitBusy} placeholder={t('compose.subject')} testID="compose-subject" containerStyle={styles.field} />
          <View style={styles.field}>
            <Text style={[typeScale.labelMedium, { color: colors.textMuted }]}>{t('compose.body')}</Text>
            <TextInput editable={!sending && !exitBusy} testID="compose-body" accessibilityLabel={t('compose.body')} value={body} onChangeText={setBody} placeholder={t('mobile.compose.bodyPlaceholder')} placeholderTextColor={colors.textFaint} multiline textAlignVertical="top" autoFocus={initialFocus === 'body'} style={[typeScale.bodyLarge, styles.bodyInput, { color: colors.text, borderColor: colors.inputBorder, backgroundColor: colors.reading }]} />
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
              <AppButton label={t('mobile.compose.discard')} variant="text" disabled={exitBusy} onPress={() => void discard()} />
              <AppButton label={t('mobile.compose.saveDraft')} disabled={exitBusy} onPress={() => void saveAndClose()} />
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
