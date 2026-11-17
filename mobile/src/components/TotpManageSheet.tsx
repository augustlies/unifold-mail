/**
 * 归一（Unifold）安卓两步验证管理面板（M9-T15）。
 *
 * 打开先调 `setupTOTP()`：成功说明未启用，展示手动密钥与 6 位码输入；返回
 * `TOTP_ALREADY_ENABLED` 说明已启用，改展示「密码 + 动态码」关闭表单。启用成功后展示
 * 8 个恢复码（仅此一次）。关闭面板即擦掉密钥 / 恢复码 / 密码，且这些值不写日志、不进快照。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import * as Clipboard from 'expo-clipboard';
import * as Linking from 'expo-linking';
import { X } from 'lucide-react-native';

import { UnifoldApiError, type TotpSetupPayload, type UnifoldClient } from '@unifold/shared';

import { t } from '../i18n/mobileI18n';
import { useTheme } from '../theme/ThemeProvider';
import { MIN_TOUCH_SIZE, radius, space } from '../theme/tokens';
import { fontFamily, typeScale } from '../theme/typography';
import { showSnackbar } from './SnackbarHost';
import { AppButton, AppInput } from './ui/Primitives';
import { SheetScrim, SheetSurface } from './ui/Surfaces';

type Phase = 'loading' | 'setup' | 'recovery' | 'enabled' | 'error';

/** 接口失败 → 面板文案；只按错误码分类，不回显任何密钥或密码。 */
function describeError(cause: unknown): string {
  if (!(cause instanceof UnifoldApiError)) return t('mobile.settings.totp.errorGeneric');
  if (cause.status === 401) return t('mobile.settings.totp.errorExpired');
  if (cause.code === 'INVALID_TOTP' || cause.code === 'TOTP_SETUP_INVALID') return t('mobile.settings.totp.errorCode');
  if (cause.code === 'INVALID_CREDENTIALS') return t('mobile.settings.totp.errorPassword');
  return t('mobile.settings.totp.errorGeneric');
}

function isAllowedOtpauthUri(raw: string): boolean {
  try {
    return new URL(raw).protocol === 'otpauth:';
  } catch {
    return false;
  }
}

export interface TotpManageSheetProps {
  visible: boolean;
  client: UnifoldClient | null;
  onClose: () => void;
  /** 面板判定出的真实状态（`setupTOTP` / `enable` / `disable` 的返回）。 */
  onStatusChange?: (enabled: boolean) => void;
  /** 预览 / 测试：直接展示这组恢复码，不请求接口。 */
  initialRecoveryCodes?: readonly string[];
}

/** 两步验证管理面板：未启用时绑定，已启用时关闭，成功后展示恢复码。 */
export function TotpManageSheet({ visible, client, onClose, onStatusChange, initialRecoveryCodes }: TotpManageSheetProps) {
  const { colors, reduceMotion } = useTheme();
  const [phase, setPhase] = useState<Phase>('loading');
  const [setup, setSetup] = useState<TotpSetupPayload | null>(null);
  const [recoveryCodes, setRecoveryCodes] = useState<readonly string[]>([]);
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const statusRef = useRef(onStatusChange);
  statusRef.current = onStatusChange;

  useEffect(() => {
    if (!visible) return;
    setCode(''); setPassword(''); setError(null); setBusy(false); setSetup(null); setRecoveryCodes([]);
    if (initialRecoveryCodes && initialRecoveryCodes.length > 0) {
      setRecoveryCodes([...initialRecoveryCodes]); setPhase('recovery'); return;
    }
    setPhase('loading');
    if (!client) { setError(t('mobile.settings.totp.errorExpired')); setPhase('error'); return; }
    let active = true;
    client.setupTOTP()
      .then((payload) => { if (!active) return; setSetup(payload); setPhase('setup'); statusRef.current?.(false); })
      .catch((cause: unknown) => {
        if (!active) return;
        if (cause instanceof UnifoldApiError && cause.code === 'TOTP_ALREADY_ENABLED') {
          setPhase('enabled'); statusRef.current?.(true); return;
        }
        setError(describeError(cause)); setPhase('error');
      });
    return () => { active = false; };
  }, [visible, client, initialRecoveryCodes, attempt]);

  // 关闭即擦掉内存里的密钥、恢复码与密码，避免下次打开或调试时残留。
  const close = useCallback(() => {
    setSetup(null); setRecoveryCodes([]); setCode(''); setPassword(''); setError(null); setPhase('loading');
    onClose();
  }, [onClose]);

  async function copy(text: string) {
    try { await Clipboard.setStringAsync(text); showSnackbar({ message: t('mobile.settings.totp.copied') }); }
    catch { showSnackbar({ message: t('mobile.settings.totp.copyFailed') }); }
  }

  async function enable() {
    if (!client || !setup) return;
    if (!/^\d{6}$/.test(code)) { setError(t('mobile.settings.totp.errorCode')); return; }
    setBusy(true); setError(null);
    try {
      const payload = await client.enableTOTP({ setup_ticket: setup.setup_ticket, code });
      setSetup(null); setRecoveryCodes(payload.recovery_codes); setPhase('recovery'); statusRef.current?.(payload.totp_enabled);
    } catch (cause) { setError(describeError(cause)); } finally { setBusy(false); }
  }

  async function disable() {
    if (!client) return;
    if (!password || !/^\d{6}$/.test(code)) { setError(t('mobile.settings.totp.errorPassword')); return; }
    setBusy(true); setError(null);
    try {
      const payload = await client.disableTOTP({ password, code });
      statusRef.current?.(payload.totp_enabled);
      showSnackbar({ message: t('mobile.settings.totp.disabled') });
      close();
    } catch (cause) { setError(describeError(cause)); } finally { setBusy(false); }
  }

  return (
    <Modal visible={visible} transparent animationType={reduceMotion ? 'none' : 'slide'} statusBarTranslucent onRequestClose={close}>
      <StatusBar style="light" />
      <View style={styles.root}>
        <SheetScrim testID="totp-sheet-scrim" accessibilityLabel={t('mobile.settings.totp.close')} onPress={close} />
        <SheetSurface testID="totp-sheet" maxHeight="90%">
          <View style={[styles.handle, { backgroundColor: colors.outline }]} />
          <View style={styles.header}>
            <Text accessibilityRole="header" style={[typeScale.titleMedium, styles.title, { color: colors.text }]}>{t('mobile.settings.totp.title')}</Text>
            <Pressable testID="totp-sheet-close" accessibilityRole="button" accessibilityLabel={t('mobile.settings.totp.close')} onPress={close} style={styles.closeButton}>
              <X size={20} color={colors.textMuted} />
            </Pressable>
          </View>
          <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
            {phase === 'loading' ? (
              <View style={styles.state}>
                <ActivityIndicator color={colors.accent} />
                <Text style={[typeScale.bodyMedium, { color: colors.textMuted }]}>{t('mobile.settings.totp.loading')}</Text>
              </View>
            ) : null}

            {phase === 'setup' && setup ? (
              <>
                <Text style={[typeScale.bodyMedium, { color: colors.textMuted }]}>{t('mobile.settings.totp.setupHint')}</Text>
                <View style={[styles.secretBox, { backgroundColor: colors.surfaceVariant, borderColor: colors.outline }]}>
                  <Text style={[typeScale.labelMedium, { color: colors.textMuted }]}>{t('mobile.settings.totp.secret')}</Text>
                  <Text selectable style={[typeScale.bodyLarge, styles.secret, { color: colors.text }]}>{setup.secret}</Text>
                </View>
                <View style={styles.actions}>
                  <AppButton testID="totp-copy-secret" variant="outlined" label={t('mobile.settings.totp.copySecret')} onPress={() => void copy(setup.secret)} />
                  <AppButton testID="totp-open-app" variant="outlined" label={t('mobile.settings.totp.openApp')}
                    onPress={() => {
                      if (!isAllowedOtpauthUri(setup.otpauth_uri)) {
                        showSnackbar({ message: t('mobile.settings.totp.openFailed') });
                        return;
                      }
                      Linking.openURL(setup.otpauth_uri).catch(() => showSnackbar({ message: t('mobile.settings.totp.openFailed') }));
                    }} />
                </View>
                <AppInput testID="totp-code" label={t('mobile.settings.totp.code')} value={code} onChangeText={setCode}
                  keyboardType="number-pad" maxLength={6} autoComplete="one-time-code" textContentType="oneTimeCode" />
                {error ? <Text accessibilityLiveRegion="polite" style={[typeScale.bodySmall, { color: colors.destructive }]}>{error}</Text> : null}
                <AppButton testID="totp-enable" label={busy ? t('mobile.settings.totp.activating') : t('mobile.settings.totp.activate')} loading={busy} onPress={() => void enable()} />
              </>
            ) : null}

            {phase === 'recovery' ? (
              <>
                <Text accessibilityRole="header" style={[typeScale.titleSmall, { color: colors.text }]}>{t('mobile.settings.totp.recoveryTitle')}</Text>
                <Text style={[typeScale.bodyMedium, { color: colors.textMuted }]}>{t('mobile.settings.totp.recoveryHint')}</Text>
                <View testID="totp-recovery-codes" style={styles.codeGrid}>
                  {recoveryCodes.map((value) => (
                    <Text key={value} selectable style={[typeScale.bodyLarge, styles.recoveryCode, { color: colors.text, backgroundColor: colors.surfaceVariant }]}>{value}</Text>
                  ))}
                </View>
                <View style={styles.actions}>
                  <AppButton testID="totp-copy-codes" variant="outlined" label={t('mobile.settings.totp.copyAll')} onPress={() => void copy(recoveryCodes.join('\n'))} />
                  <AppButton testID="totp-recovery-done" label={t('mobile.settings.totp.savedClose')} onPress={close} />
                </View>
              </>
            ) : null}

            {phase === 'enabled' ? (
              <>
                <Text style={[typeScale.bodyMedium, { color: colors.textMuted }]}>{t('mobile.settings.totp.disableHint')}</Text>
                <AppInput testID="totp-password" label={t('mobile.settings.totp.password')} value={password} onChangeText={setPassword}
                  secureTextEntry autoCapitalize="none" autoComplete="current-password" textContentType="password" />
                <AppInput testID="totp-disable-code" label={t('mobile.settings.totp.code')} value={code} onChangeText={setCode}
                  keyboardType="number-pad" maxLength={6} autoComplete="one-time-code" textContentType="oneTimeCode" />
                {error ? <Text accessibilityLiveRegion="polite" style={[typeScale.bodySmall, { color: colors.destructive }]}>{error}</Text> : null}
                <View style={styles.actions}>
                  <AppButton testID="totp-disable" variant="destructive" label={busy ? t('mobile.settings.totp.disabling') : t('mobile.settings.totp.disable')} loading={busy} onPress={() => void disable()} />
                  <AppButton testID="totp-enabled-close" variant="text" label={t('mobile.settings.totp.close')} onPress={close} />
                </View>
              </>
            ) : null}

            {phase === 'error' ? (
              <>
                <Text accessibilityLiveRegion="polite" style={[typeScale.bodyMedium, { color: colors.destructive }]}>{error}</Text>
                <View style={styles.actions}>
                  <AppButton testID="totp-retry" variant="outlined" label={t('mobile.settings.totp.retry')} onPress={() => setAttempt((value) => value + 1)} />
                  <AppButton testID="totp-error-close" variant="text" label={t('mobile.settings.totp.close')} onPress={close} />
                </View>
              </>
            ) : null}
          </ScrollView>
        </SheetSurface>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: 'flex-end' },
  handle: { alignSelf: 'center', width: 32, height: 4, borderRadius: 2 },
  header: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingLeft: space.lg, paddingRight: space.sm, paddingTop: space.sm },
  title: { flex: 1 },
  closeButton: { width: MIN_TOUCH_SIZE, height: MIN_TOUCH_SIZE, alignItems: 'center', justifyContent: 'center', borderRadius: radius.control },
  body: { padding: space.lg, gap: space.md, paddingBottom: space.md },
  state: { alignItems: 'center', gap: space.sm, paddingVertical: space.xl },
  secretBox: { gap: space.xs, borderRadius: radius.control, borderWidth: 1, padding: space.md },
  secret: { fontFamily: fontFamily.mono, letterSpacing: 1 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  codeGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  recoveryCode: { width: '47%', flexGrow: 1, minHeight: MIN_TOUCH_SIZE, borderRadius: radius.control, paddingHorizontal: space.md, paddingVertical: space.sm, fontFamily: fontFamily.mono, textAlignVertical: 'center' },
});
