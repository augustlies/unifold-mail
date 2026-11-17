/**
 * 归一（Unifold）安卓「账户安全」分区（M9-T15）。
 *
 * 展示服务器地址、登录用户名与系统状态；主密钥未备份时由 `MasterKeyWarning` 在设置页
 * 最上方给红色警告（与这里共用 `system-status` 查询）。下面依次是修改用户名、修改密码、
 * 两步验证入口、退出本机与登出所有设备；后两者成功后清本机凭据与离线缓存并回登录页。
 *
 * M9-FIX4：改密码 / 登出所有设备成功时先 `purgeLocalMailCache(queryClient)`（停持久化 →
 * 取消在途查询 → 清内存 → 清磁盘），再 `logout()`；顺序不能反，否则上一位用户的内存
 * 缓存会被节流写入重新落盘。失败路径不动缓存也不登出。
 */
import { useEffect, useState } from 'react';
import { ActivityIndicator, Modal, StyleSheet, Text, View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { UnifoldApiError, type UnifoldClient } from '@unifold/shared';

import { useAuthStore } from '../auth/authStore';
import { t } from '../i18n/mobileI18n';
import { purgeLocalMailCache } from '../offline/queryPersistence';
import { useTheme } from '../theme/ThemeProvider';
import { MIN_TOUCH_SIZE, radius, space } from '../theme/tokens';
import { typeScale } from '../theme/typography';
import { showSnackbar } from './SnackbarHost';
import { TotpManageSheet } from './TotpManageSheet';
import { AppButton, AppInput } from './ui/Primitives';
import { DialogSurface, SheetScrim } from './ui/Surfaces';

const SYSTEM_STATUS_KEY = ['system-status'] as const;

/** 接口失败 → 分区文案；只按状态码 / 错误码分类，不回显密码。 */
function describeError(cause: unknown, kind: 'username' | 'password'): string {
  if (!(cause instanceof UnifoldApiError)) return t('errors.network');
  if (cause.status === 429) return t('security.password.errorRateLimited');
  if (cause.code === 'INVALID_CREDENTIALS') return kind === 'username' ? t('security.username.errorCurrent') : t('security.password.errorCurrent');
  if (cause.code === 'USERNAME_TAKEN') return t('security.username.errorTaken');
  if (cause.code === 'USERNAME_UNCHANGED') return t('security.username.unchanged');
  if (cause.code === 'PASSWORD_TOO_WEAK') return t('security.password.errorWeak');
  if (cause.status === 401) return t('security.errorExpired');
  return kind === 'username' ? t('security.username.errorGeneric') : t('security.password.errorGeneric');
}

/** 主密钥未备份警告：只在 `systemStatus.master_key_unbacked_up === true` 时出现。 */
export function MasterKeyWarning({ client }: { client: UnifoldClient | null }) {
  const { colors } = useTheme();
  const queryClient = useQueryClient();
  const status = useQuery({ queryKey: SYSTEM_STATUS_KEY, enabled: client !== null,
    queryFn: () => (client ? client.systemStatus() : Promise.reject(new Error('client unavailable'))) });
  const ack = useMutation({
    mutationFn: () => (client ? client.ackMasterKeyBackup() : Promise.reject(new Error('client unavailable'))),
    onSuccess: () => {
      showSnackbar({ message: t('mobile.settings.security.masterKeyAcked') });
      void queryClient.invalidateQueries({ queryKey: SYSTEM_STATUS_KEY });
    },
    onError: () => showSnackbar({ message: t('mobile.settings.security.masterKeyAckFailed') }),
  });
  if (!status.data?.master_key_unbacked_up) return null;
  return (
    <View testID="master-key-warning" style={[styles.warning, { backgroundColor: colors.destructiveSoft, borderColor: colors.destructive }]}>
      <Text accessibilityRole="header" style={[typeScale.titleSmall, { color: colors.destructive }]}>{t('mobile.settings.security.masterKeyTitle')}</Text>
      <Text style={[typeScale.bodySmall, { color: colors.destructive }]}>{t('mobile.settings.security.masterKeyBody')}</Text>
      <AppButton testID="master-key-ack" variant="destructive" loading={ack.isPending}
        label={ack.isPending ? t('mobile.settings.security.masterKeyAcking') : t('mobile.settings.security.masterKeyAck')}
        onPress={() => ack.mutate()} />
    </View>
  );
}

export interface AccountSecuritySectionProps {
  client: UnifoldClient | null;
  serverUrl: string;
  username: string;
  /** 用户名改成功后同步给设置页顶部的展示。 */
  onUsernameChanged?: (next: string) => void;
  /** 预览 / 测试：首帧弹出登出确认、打开两步验证面板或展示恢复码。 */
  initialRevokeAllOpen?: boolean;
  initialTotpOpen?: boolean;
  initialTotpRecoveryCodes?: readonly string[];
}

/** 账户安全分区：身份展示、用户名 / 密码、两步验证与会话。 */
export function AccountSecuritySection({ client, serverUrl, username, onUsernameChanged, initialRevokeAllOpen = false,
  initialTotpOpen = false, initialTotpRecoveryCodes }: AccountSecuritySectionProps) {
  const { colors, reduceMotion } = useTheme();
  const queryClient = useQueryClient();
  const logout = useAuthStore((state) => state.logout);
  const [displayUsername, setDisplayUsername] = useState(username);
  const [totpEnabled, setTotpEnabled] = useState<boolean | null>(null);
  const [totpOpen, setTotpOpen] = useState(initialTotpOpen);
  const [revokeOpen, setRevokeOpen] = useState(initialRevokeAllOpen);
  const [revokeBusy, setRevokeBusy] = useState(false);
  const [usernamePassword, setUsernamePassword] = useState('');
  const [usernameNext, setUsernameNext] = useState('');
  const [usernameBusy, setUsernameBusy] = useState(false);
  const [usernameError, setUsernameError] = useState<string | null>(null);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const status = useQuery({ queryKey: SYSTEM_STATUS_KEY, enabled: client !== null,
    queryFn: () => (client ? client.systemStatus() : Promise.reject(new Error('client unavailable'))) });

  useEffect(() => setDisplayUsername(username), [username]);

  /** 改密码 / 登出所有设备后：先清内存与磁盘缓存，再清凭据（登录状态机自动回登录页）。 */
  async function finishSignOut() {
    await purgeLocalMailCache(queryClient);
    await logout();
  }

  async function changeUsername() {
    const next = usernameNext.trim();
    if (next.length < 3 || next.length > 64) return setUsernameError(t('security.username.invalid'));
    if (next === displayUsername) return setUsernameError(t('security.username.unchanged'));
    if (!client) return setUsernameError(t('security.username.errorGeneric'));
    setUsernameBusy(true);
    setUsernameError(null);
    try {
      const payload = await client.changeUsername({ current_password: usernamePassword, new_username: next });
      setDisplayUsername(payload.username);
      onUsernameChanged?.(payload.username);
      setUsernamePassword('');
      setUsernameNext('');
      showSnackbar({ message: t('security.username.done', { username: payload.username }) });
    } catch (cause) {
      setUsernameError(describeError(cause, 'username'));
    } finally {
      setUsernameBusy(false);
    }
  }

  async function changePassword() {
    if (newPassword.length < 12) return setPasswordError(t('security.password.tooShort'));
    if (newPassword !== confirmPassword) return setPasswordError(t('security.password.mismatch'));
    if (!client) return setPasswordError(t('security.password.errorGeneric'));
    setPasswordBusy(true);
    setPasswordError(null);
    try {
      await client.changePassword({ current_password: currentPassword, new_password: newPassword });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      await finishSignOut();
    } catch (cause) {
      setPasswordError(describeError(cause, 'password'));
    } finally {
      setPasswordBusy(false);
    }
  }

  async function revokeAll() {
    if (!client) return;
    setRevokeBusy(true);
    try {
      await client.revokeAllSessions();
      setRevokeOpen(false);
      await finishSignOut();
    } catch {
      setRevokeOpen(false);
      showSnackbar({ message: t('security.password.errorGeneric') });
    } finally {
      setRevokeBusy(false);
    }
  }

  return (
    <View testID="account-security-section" style={styles.section}>
      <Text accessibilityRole="header" style={[typeScale.titleMedium, { color: colors.text }]}>{t('security.title')}</Text>
      <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.outline }]}>
        <View style={styles.row}>
          <Text style={[typeScale.labelMedium, { color: colors.textMuted }]}>{t('mobile.settings.security.server')}</Text>
          <Text numberOfLines={1} style={[typeScale.bodyMedium, styles.value, { color: colors.text }]}>{serverUrl}</Text>
        </View>
        <View style={styles.row}>
          <Text style={[typeScale.labelMedium, { color: colors.textMuted }]}>{t('mobile.settings.security.username')}</Text>
          <Text numberOfLines={1} style={[typeScale.bodyMedium, styles.value, { color: colors.text }]}>{displayUsername}</Text>
        </View>
        <View style={styles.row}>
          <Text style={[typeScale.labelMedium, { color: colors.textMuted }]}>{t('mobile.settings.security.status')}</Text>
          {status.isPending ? <ActivityIndicator size="small" color={colors.accent} /> : status.isError || !status.data ? (
            <View style={styles.inline}>
              <Text style={[typeScale.bodySmall, { color: colors.destructive }]}>{t('mobile.settings.security.statusFailed')}</Text>
              <AppButton testID="system-status-retry" variant="text" label={t('mobile.settings.security.statusRetry')} onPress={() => void status.refetch()} />
            </View>
          ) : (
            <Text style={[typeScale.bodySmall, styles.value, { color: colors.textMuted }]}>
              {t('mobile.settings.security.statusOk', { journal: status.data.database.journal_mode, alloc: status.data.alloc_mb, sys: status.data.sys_mb })}
            </Text>
          )}
        </View>
        <View style={styles.row}>
          <View style={styles.rowText}>
            <Text style={[typeScale.bodyLarge, { color: colors.text }]}>{t('security.totpName')}</Text>
            <Text style={[typeScale.bodySmall, { color: totpEnabled ? colors.success : colors.textMuted }]}>
              {totpEnabled === null ? t('mobile.settings.security.totpUnknown') : totpEnabled ? t('mobile.settings.security.totpOn') : t('mobile.settings.security.totpOff')}
            </Text>
          </View>
          <AppButton testID="totp-manage" variant="outlined" label={t('mobile.settings.security.totpManage')} onPress={() => setTotpOpen(true)} />
        </View>
      </View>

      <Text accessibilityRole="header" style={[typeScale.titleSmall, { color: colors.text }]}>{t('security.username.title')}</Text>
      <Text style={[typeScale.bodySmall, { color: colors.textMuted }]}>{t('security.username.intro')}</Text>
      <AppInput testID="username-next" label={t('security.username.new')} value={usernameNext} onChangeText={setUsernameNext} autoCapitalize="none" autoComplete="username" hint={t('security.username.hint')} />
      <AppInput testID="username-password" label={t('security.username.password')} value={usernamePassword} onChangeText={setUsernamePassword} secureTextEntry autoCapitalize="none" autoComplete="current-password" />
      {usernameError ? <Text accessibilityLiveRegion="polite" style={[typeScale.bodySmall, { color: colors.destructive }]}>{usernameError}</Text> : null}
      <AppButton testID="username-submit" variant="outlined" loading={usernameBusy}
        label={usernameBusy ? t('security.username.submitting') : t('security.username.submit')} onPress={() => void changeUsername()} />

      <Text accessibilityRole="header" style={[typeScale.titleSmall, { color: colors.text }]}>{t('security.password.title')}</Text>
      <Text style={[typeScale.bodySmall, { color: colors.textMuted }]}>{t('security.password.intro')}</Text>
      <AppInput testID="password-current" label={t('security.password.current')} value={currentPassword} onChangeText={setCurrentPassword} secureTextEntry autoCapitalize="none" autoComplete="current-password" />
      <AppInput testID="password-new" label={t('security.password.new')} value={newPassword} onChangeText={setNewPassword} secureTextEntry autoCapitalize="none" autoComplete="new-password" hint={t('security.password.hint')} />
      <AppInput testID="password-confirm" label={t('security.password.confirm')} value={confirmPassword} onChangeText={setConfirmPassword} secureTextEntry autoCapitalize="none" autoComplete="new-password" />
      {passwordError ? <Text accessibilityLiveRegion="polite" style={[typeScale.bodySmall, { color: colors.destructive }]}>{passwordError}</Text> : null}
      <AppButton testID="password-submit" loading={passwordBusy}
        label={passwordBusy ? t('security.password.submitting') : t('security.password.submit')} onPress={() => void changePassword()} />

      <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.outline }]}>
        <View style={styles.rowText}>
          <Text style={[typeScale.bodyLarge, { color: colors.text }]}>{t('mobile.settings.security.logoutLocal')}</Text>
          <Text style={[typeScale.bodySmall, { color: colors.textMuted }]}>{t('mobile.settings.security.logoutLocalHint')}</Text>
        </View>
        <AppButton testID="logout-local" variant="outlined" label={t('mobile.settings.security.logoutLocal')} onPress={() => void finishSignOut()} />
        <View style={[styles.divider, { backgroundColor: colors.outline }]} />
        <View style={styles.rowText}>
          <Text style={[typeScale.bodyLarge, { color: colors.text }]}>{t('mobile.settings.security.revokeAll')}</Text>
          <Text style={[typeScale.bodySmall, { color: colors.textMuted }]}>{t('mobile.settings.security.revokeAllHint')}</Text>
        </View>
        <AppButton testID="revoke-all" variant="destructive" label={t('mobile.settings.security.revokeAll')} onPress={() => setRevokeOpen(true)} />
      </View>
      <TotpManageSheet visible={totpOpen} client={client} onClose={() => setTotpOpen(false)} onStatusChange={setTotpEnabled}
        initialRecoveryCodes={initialTotpRecoveryCodes} />
      <Modal visible={revokeOpen} transparent animationType={reduceMotion ? 'none' : 'fade'} statusBarTranslucent onRequestClose={() => setRevokeOpen(false)}>
        <View style={styles.dialogRoot}>
          <SheetScrim accessibilityLabel={t('mobile.settings.security.revokeAll')} onPress={() => setRevokeOpen(false)} />
          <DialogSurface testID="revoke-all-dialog" style={styles.dialog}>
            <Text accessibilityRole="header" style={[typeScale.titleMedium, { color: colors.text }]}>{t('mobile.settings.security.revokeAll')}</Text>
            <Text style={[typeScale.bodyMedium, { color: colors.textMuted }]}>{t('mobile.settings.security.revokeAllConfirm')}</Text>
            <View style={styles.dialogActions}>
              <AppButton testID="revoke-all-cancel" variant="text" label={t('mobile.settings.security.revokeAllCancel')} onPress={() => setRevokeOpen(false)} />
              <AppButton testID="revoke-all-confirm" variant="destructive" loading={revokeBusy}
                label={revokeBusy ? t('security.password.revoking') : t('mobile.settings.security.revokeAll')} onPress={() => void revokeAll()} />
            </View>
          </DialogSurface>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: space.md },
  card: { gap: space.sm, borderRadius: radius.card, borderWidth: 1, padding: space.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: MIN_TOUCH_SIZE },
  rowText: { flex: 1, gap: 2 },
  value: { flex: 1, textAlign: 'right' },
  inline: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: space.xs },
  divider: { height: StyleSheet.hairlineWidth, marginVertical: space.xs },
  warning: { gap: space.sm, borderRadius: radius.card, borderWidth: 1, padding: space.md },
  dialogRoot: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: space.xl },
  dialog: { width: '100%', maxWidth: 420, gap: space.md, padding: space.xl },
  dialogActions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: space.sm },
});
