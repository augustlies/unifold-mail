/**
 * 归一（Unifold）安卓「编辑邮箱」底部面板（M9-T11）：显示名称、颜色圆点、只收不发、自动同步、同步天数，
 * 需要时展开「更换授权码」（留空表示不修改，保存后由后端重新加密），另有「立即同步」与二次确认的「移除邮箱」。
 * 系统返回键与点遮罩都能收起（`Modal.onRequestClose`），每行 ≥48dp；色点用描边 + `accessibilityState.selected`
 * 报给读屏，不只靠颜色区分。
 *
 * M9-FIX2：两个开关改成与搜索页完全一致的写法（整行 ≥48dp 的 `accessibilityRole="switch"`
 * 可点行 + 内层不接收触控的 `Switch`，四色全部走 `switchPaint`），深色下开/关都看得清；
 * 面板打开期间把状态栏图标切成浅色，遮罩压到状态栏上时时钟不会被深色图标遮没。
 */
import { useEffect, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { useMutation } from '@tanstack/react-query';
import { StatusBar } from 'expo-status-bar';
import { KeyRound, RefreshCw, Trash2, X } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { UnifoldApiError, type Account, type PatchAccountRequest, type UnifoldClient } from '@unifold/shared';

import { t, type MobileTranslationKey } from '../i18n/mobileI18n';
import { useTheme } from '../theme/ThemeProvider';
import { MIN_TOUCH_SIZE, radius, shadows as shadowTokens, space } from '../theme/tokens';
import { fontFamily, typeScale } from '../theme/typography';
import { showSnackbar } from './SnackbarHost';
import { AppButton, AppInput, FilterChip, switchPaint } from './ui/Primitives';

/** 与数据库默认色标一致（与 Web 端同色板）：给每个邮箱挑一个专属颜色。 */
export const ACCOUNT_COLORS = ['#3B82F6', '#4F46E5', '#10B981', '#F59E0B', '#EF4444', '#8B5CF6', '#EC4899', '#14B8A6'];

export const SYNC_DAYS_CHOICES: { days: number; labelKey: MobileTranslationKey }[] = [
  { days: 30, labelKey: 'accounts.syncChoice.days30' }, { days: 90, labelKey: 'accounts.syncChoice.days90' },
  { days: 365, labelKey: 'accounts.syncChoice.year1' }, { days: 0, labelKey: 'accounts.syncChoice.all' }];

/** 账号接口失败 → 词典文案（401/429 单独提示，其余回后端消息或网络文案）。 */
export function describeAccountError(error: unknown): string {
  if (!(error instanceof UnifoldApiError)) return t('accounts.error.network');
  if (error.status === 401) return t('accounts.error.sessionExpired');
  if (error.status === 429) return t('accounts.error.rateLimited');
  return error.message || t('errors.generic');
}

/**
 * 开关行：整行 ≥48dp 可点（与搜索页同一套结构与配色），内层 Switch 只负责画，
 * 读屏只报一个 switch 控件，开关状态走 `accessibilityState.checked`。
 */
function SwitchRow({ label, hint, value, onChange, testID }: {
  label: string; hint: string; value: boolean; onChange: (next: boolean) => void; testID: string;
}) {
  const { colors } = useTheme();
  const paint = switchPaint(colors);
  return (
    <Pressable
      testID={testID}
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityHint={hint}
      accessibilityState={{ checked: value }}
      onPress={() => onChange(!value)}
      style={({ pressed }) => [styles.switchRow, { borderColor: colors.outline, opacity: pressed ? 0.8 : 1 }]}
    >
      <View style={styles.switchText}>
        <Text style={[typeScale.bodyLarge, { color: colors.text }]}>{label}</Text>
        <Text style={[typeScale.bodySmall, { color: colors.textMuted }]}>{hint}</Text>
      </View>
      <Switch
        testID={`${testID}-switch`}
        pointerEvents="none"
        accessible={false}
        value={value}
        trackColor={{ false: paint.trackOff, true: paint.trackOn }}
        thumbColor={value ? paint.thumbOn : paint.thumbOff}
      />
    </Pressable>
  );
}

export interface AccountEditSheetProps {
  /** 要编辑的邮箱；`null` 表示面板关闭。 */
  account: Account | null;
  client: UnifoldClient | null;
  credentialOpen?: boolean;
  onClose: () => void;
  onChanged: () => void;
}

export function AccountEditSheet({ account, client, credentialOpen = false, onClose, onChanged }: AccountEditSheetProps) {
  const { colors, reduceMotion, scheme } = useTheme();
  const insets = useSafeAreaInsets();
  const [displayName, setDisplayName] = useState('');
  const [color, setColor] = useState(ACCOUNT_COLORS[0]);
  const [receiveOnly, setReceiveOnly] = useState(false);
  const [syncEnabled, setSyncEnabled] = useState(true);
  const [syncDays, setSyncDays] = useState(30);
  const [credential, setCredential] = useState('');
  const [showCredential, setShowCredential] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // 每次打开都从该邮箱的当前值重新填表，避免上次编辑的内容被误提交。
  useEffect(() => {
    if (!account) return;
    setDisplayName(account.display_name ?? ''); setColor(account.color || ACCOUNT_COLORS[0]);
    setReceiveOnly(account.receive_only); setSyncEnabled(account.sync_enabled); setSyncDays(account.sync_days);
    setCredential(''); setShowCredential(credentialOpen); setConfirmRemove(false); setError(null);
  }, [account, credentialOpen]);

  const email = account?.email_address ?? '';
  const save = useMutation({
    mutationFn: (patch: PatchAccountRequest) =>
      (client && account ? client.updateAccount(account.id, patch) : Promise.reject(new Error('client unavailable'))),
    onSuccess: (updated) => { showSnackbar({ message: t('mobile.accounts.saved', { email: updated.email_address }) }); onChanged(); onClose(); },
    onError: (cause) => setError(describeAccountError(cause)),
  });
  const sync = useMutation({
    mutationFn: () => (client && account ? client.syncAccount(account.id) : Promise.reject(new Error('client unavailable'))),
    onSuccess: () => { showSnackbar({ message: t('mobile.accounts.syncStarted', { email }) }); onChanged(); },
    onError: () => showSnackbar({ message: t('mobile.accounts.syncFailed') }),
  });
  const remove = useMutation({
    mutationFn: () => (client && account ? client.deleteAccount(account.id) : Promise.reject(new Error('client unavailable'))),
    onSuccess: () => { showSnackbar({ message: t('mobile.accounts.removed', { email }) }); onChanged(); onClose(); },
    onError: () => { setConfirmRemove(false); showSnackbar({ message: t('mobile.accounts.removeFailed') }); },
  });

  if (!account) return null;
  const busy = save.isPending || remove.isPending;

  function submit() {
    const patch: PatchAccountRequest = { display_name: displayName.trim(), color, receive_only: receiveOnly, sync_enabled: syncEnabled, sync_days: syncDays };
    if (credential.trim()) patch.credential = credential.trim();
    setError(null); save.mutate(patch);
  }

  return (
    <Modal visible transparent animationType={reduceMotion ? 'none' : 'slide'} statusBarTranslucent onRequestClose={onClose}>
      {/* 遮罩盖到状态栏：压暗后深色图标看不清，面板打开期间切成浅色图标。 */}
      <StatusBar style="light" />
      <View style={styles.root}>
        <Pressable testID="account-edit-scrim" accessibilityRole="button" accessibilityLabel={t('mobile.accounts.close')} onPress={onClose} style={[StyleSheet.absoluteFill, { backgroundColor: colors.text, opacity: 0.4 }]} />
        {/* 大浮层用磨砂：半透明底 + 高光外缘（安卓不做真模糊，靠半透明与釉边表达）。 */}
        <View testID="account-edit-sheet" style={[styles.sheet, {
          backgroundColor: colors.glassBg, borderColor: colors.glassBorder,
          boxShadow: shadowTokens[scheme].float, paddingBottom: insets.bottom + space.md,
        }]}>
          <View style={[styles.handle, { backgroundColor: colors.outline }]} />
          <View style={styles.header}>
            <View style={styles.headerText}>
              <Text accessibilityRole="header" style={[typeScale.titleMedium, { color: colors.text }]}>{t('mobile.accounts.editTitle')}</Text>
              <Text numberOfLines={1} style={[typeScale.bodySmall, styles.email, { color: colors.textMuted }]}>{email}</Text>
            </View>
            <Pressable testID="account-edit-close" accessibilityRole="button" accessibilityLabel={t('mobile.accounts.close')} onPress={onClose} style={styles.closeButton}><X size={20} color={colors.textMuted} /></Pressable>
          </View>
          <ScrollView contentContainerStyle={styles.form} keyboardShouldPersistTaps="handled">
            <AppInput testID="account-edit-name" label={t('accounts.edit.displayName')} value={displayName} onChangeText={setDisplayName} maxLength={64} />
            <View style={styles.section}>
              <Text style={[typeScale.labelMedium, { color: colors.textMuted }]}>{t('accounts.edit.colorLabel')}</Text>
              <View style={styles.colorRow}>
                {ACCOUNT_COLORS.map((option) => (
                  <Pressable key={option} testID={`account-color-${option}`} accessibilityRole="radio" accessibilityLabel={t('accounts.edit.colorOption', { color: option })} accessibilityState={{ selected: color === option }}
                    onPress={() => setColor(option)} style={[styles.colorDot, { backgroundColor: option, borderColor: color === option ? colors.text : 'transparent' }]} />
                ))}
              </View>
            </View>
            <SwitchRow testID="account-edit-receive-only" label={t('accounts.edit.receiveOnly')} hint={t('mobile.accounts.receiveOnlyHint')} value={receiveOnly} onChange={setReceiveOnly} />
            <SwitchRow testID="account-edit-sync-enabled" label={t('accounts.edit.syncEnabled')} hint={t('mobile.accounts.syncEnabledHint')} value={syncEnabled} onChange={setSyncEnabled} />
            <View style={styles.section}>
              <Text style={[typeScale.labelMedium, { color: colors.textMuted }]}>{t('mobile.accounts.syncDaysLabel')}</Text>
              <View style={styles.chipRow}>
                {SYNC_DAYS_CHOICES.map(({ days, labelKey }) => (
                  <FilterChip key={days} testID={`account-sync-days-${days}`} label={t(labelKey)} selected={syncDays === days} onPress={() => setSyncDays(days)} />
                ))}
              </View>
            </View>
            {showCredential ? (
              <AppInput testID="account-edit-credential" label={t('accounts.credential.label')} value={credential} onChangeText={setCredential} secureTextEntry autoCapitalize="none" autoComplete="new-password"
                placeholder={t('mobile.accounts.credentialKeep')} hint={t('mobile.accounts.credentialHint')} />
            ) : (
              <AppButton testID="account-edit-credential-toggle" label={t('mobile.accounts.updateCredential')} variant="outlined" icon={<KeyRound size={18} color={colors.text} />} onPress={() => setShowCredential(true)} />
            )}
            {error ? <Text accessibilityLiveRegion="polite" style={[typeScale.bodySmall, { color: colors.destructive }]}>{error}</Text> : null}
            <View style={styles.actions}>
              <AppButton testID="account-edit-sync" variant="tonal" loading={sync.isPending} disabled={busy} onPress={() => sync.mutate()} icon={<RefreshCw size={18} color={colors.accent} />}
                label={sync.isPending ? t('mobile.accounts.syncingNow') : t('mobile.accounts.syncNow')} />
              <AppButton testID="account-edit-save" loading={save.isPending} disabled={busy} onPress={submit} label={save.isPending ? t('accounts.edit.saving') : t('accounts.edit.save')} />
            </View>
            <AppButton testID="account-edit-remove" label={t('mobile.accounts.remove')} variant="text" disabled={busy} icon={<Trash2 size={18} color={colors.destructive} />} onPress={() => setConfirmRemove(true)} />
          </ScrollView>
        </View>
        {confirmRemove ? (
          <Modal visible transparent animationType="fade" statusBarTranslucent onRequestClose={() => setConfirmRemove(false)}>
            <View style={styles.dialogRoot}>
              <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.text, opacity: 0.45 }]} />
              <View testID="account-remove-dialog" accessibilityViewIsModal style={[styles.dialog, {
                backgroundColor: colors.popover, borderColor: colors.rim, boxShadow: shadowTokens[scheme].float,
              }]}>
                <Text accessibilityRole="header" style={[typeScale.titleMedium, { color: colors.text }]}>{t('mobile.accounts.removeTitle')}</Text>
                <Text style={[typeScale.bodyMedium, { color: colors.textMuted }]}>{t('accounts.card.deleteConfirm', { email })}</Text>
                <View style={styles.dialogActions}>
                  <AppButton testID="account-remove-cancel" label={t('accounts.edit.cancel')} variant="text" onPress={() => setConfirmRemove(false)} />
                  <AppButton testID="account-remove-confirm" label={t('mobile.accounts.remove')} variant="destructive" loading={remove.isPending} onPress={() => remove.mutate()} />
                </View>
              </View>
            </View>
          </Modal>
        ) : null}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: 'flex-end' },
  sheet: { maxHeight: '88%', borderTopLeftRadius: radius.slab, borderTopRightRadius: radius.slab, borderTopWidth: 1, paddingTop: space.sm },
  handle: { alignSelf: 'center', width: 32, height: 4, borderRadius: 2 },
  header: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingLeft: space.lg, paddingRight: space.sm, paddingTop: space.sm },
  headerText: { flex: 1, gap: 2 },
  email: { fontFamily: fontFamily.mono },
  closeButton: { width: MIN_TOUCH_SIZE, height: MIN_TOUCH_SIZE, alignItems: 'center', justifyContent: 'center', borderRadius: radius.control },
  form: { padding: space.lg, gap: space.lg, paddingBottom: space.md },
  section: { gap: space.sm },
  colorRow: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  colorDot: { width: 36, height: 36, borderRadius: 18, borderWidth: 2 },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: MIN_TOUCH_SIZE, paddingVertical: space.sm, borderTopWidth: StyleSheet.hairlineWidth },
  switchText: { flex: 1, gap: 2 },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  dialogRoot: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: space.xl },
  dialog: { width: '100%', maxWidth: 420, gap: space.md, padding: space.xl, borderRadius: radius.card, borderWidth: 1 },
  dialogActions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: space.sm },
});
