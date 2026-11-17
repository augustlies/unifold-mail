/**
 * 归一（Unifold）安卓「设置」页（M9-T15）。
 *
 * 顺序：主密钥未备份警告（置顶）→ 外观（跟随系统 / 白瓷 / 墨釉）→ 界面语言 →
 * 通知权限与系统通知设置 → 离线缓存 → 备份说明 → 账户安全 → AI 与发件人规则。
 * 外观与语言即时生效：外观直接调 `setMode`，语言先 `setMobileLocale` 再同步
 * `updatePreferences`。通知权限、缓存清理都只动本机；危险操作在账户安全分区里二次确认。
 */
import { useEffect, useState } from 'react';
import { Linking, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { UnifoldClient } from '@unifold/shared';
import type { LocalePreference } from '@unifold/shared/i18n';

import { useAuthStore } from '../auth/authStore';
import { AccountSecuritySection, MasterKeyWarning } from '../components/AccountSecuritySection';
import { AiAndRulesSection } from '../components/AiAndRulesSection';
import { showSnackbar } from '../components/SnackbarHost';
import { AppButton, AppCard, FilterChip } from '../components/ui/Primitives';
import { setMobileLocale, t, type MobileTranslationKey } from '../i18n/mobileI18n';
import {
  currentMobileNotificationPermission,
  requestMobileNotificationPermission,
  type MobileNotificationPermission,
} from '../notifications/mobileNotifications';
import { purgeLocalMailCache } from '../offline/queryPersistence';
import { useTheme } from '../theme/ThemeProvider';
import { space, THEME_MODES, THEME_SKINS, type ThemeMode, type ThemeSkin } from '../theme/tokens';
import { typeScale } from '../theme/typography';

const THEME_LABELS: Record<ThemeMode, MobileTranslationKey> = {
  system: 'mobile.appearance.system',
  light: 'mobile.appearance.porcelain',
  cream: 'mobile.appearance.porcelain',
  dark: 'mobile.appearance.inkGlaze',
};

const SKIN_LABELS: Record<ThemeSkin, MobileTranslationKey> = {
  porcelain: 'mobile.appearance.skinPorcelain',
  kiroween: 'mobile.appearance.skinKiroween',
};

const LOCALES: { value: LocalePreference; labelKey: MobileTranslationKey }[] = [
  { value: 'system', labelKey: 'language.system' },
  { value: 'zh-CN', labelKey: 'language.zhCN' },
  { value: 'en-US', labelKey: 'language.enUS' },
];

export interface SettingsScreenProps {
  /** 缺省用登录状态机里的客户端（测试与预览可注入）。 */
  client?: UnifoldClient | null;
  serverUrl?: string;
  username?: string;
  /** 预览 / 测试：首帧打开两步验证面板。 */
  initialTotpOpen?: boolean;
  /** 预览 / 测试：首帧展示这组恢复码。 */
  initialTotpRecoveryCodes?: readonly string[];
  /** 预览 / 测试：首帧弹出「登出所有设备」确认框。 */
  initialRevokeAllOpen?: boolean;
}

/** 设置主屏：本机偏好 + 账户安全 + AI 概览。 */
export function SettingsScreen({ client: injected, serverUrl: serverUrlProp, username: usernameProp,
  initialTotpOpen, initialTotpRecoveryCodes, initialRevokeAllOpen }: SettingsScreenProps) {
  // 订阅语言变化：切换后整页（含子分区）立即用新语言重渲染。
  useTranslation();
  const { colors, mode, skin = 'porcelain', setMode, setSkin } = useTheme();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const storeClient = useAuthStore((state) => state.client);
  const storeServerUrl = useAuthStore((state) => state.serverUrl);
  const storeUsername = useAuthStore((state) => state.username);
  const client = injected === undefined ? storeClient : injected;
  const serverUrl = serverUrlProp ?? storeServerUrl;
  const [username, setUsername] = useState(usernameProp ?? storeUsername);
  const [localePref, setLocalePref] = useState<LocalePreference>('system');
  const [permission, setPermission] = useState<MobileNotificationPermission>('undetermined');
  const [notifBusy, setNotifBusy] = useState(false);
  const [cacheBusy, setCacheBusy] = useState(false);

  useEffect(() => setUsername(usernameProp ?? storeUsername), [usernameProp, storeUsername]);

  // 语言偏好以服务端为准；读到后立即应用，避免设置页显示与实际界面语言不一致。
  useEffect(() => {
    if (!client) return;
    let active = true;
    client.getPreferences()
      .then((prefs) => {
        if (!active) return;
        setLocalePref(prefs.locale);
        setMobileLocale(prefs.locale);
      })
      .catch(() => {});
    return () => { active = false; };
  }, [client]);

  useEffect(() => {
    let active = true;
    currentMobileNotificationPermission()
      .then((value) => { if (active) setPermission(value); })
      .catch(() => {});
    return () => { active = false; };
  }, []);

  function chooseLocale(next: LocalePreference) {
    setLocalePref(next);
    setMobileLocale(next);
    if (!client) return;
    client.updatePreferences({ locale: next }).catch(() => showSnackbar({ message: t('mobile.settings.languageSaveFailed') }));
  }

  async function enableNotifications() {
    setNotifBusy(true);
    try {
      const granted = await requestMobileNotificationPermission();
      setPermission(granted ? 'granted' : 'denied');
      showSnackbar({ message: granted ? t('mobile.notifications.permissionGranted') : t('mobile.notifications.permissionDenied') });
    } catch {
      showSnackbar({ message: t('mobile.notifications.permissionDenied') });
    } finally {
      setNotifBusy(false);
    }
  }

  async function clearCache() {
    setCacheBusy(true);
    try {
      // 先停持久化、取消在途查询，再清内存与磁盘（反过来会把旧数据写回磁盘）。
      await purgeLocalMailCache(queryClient);
      showSnackbar({ message: t('mobile.settings.cache.cleared') });
    } catch {
      showSnackbar({ message: t('mobile.settings.cache.failed') });
    } finally {
      setCacheBusy(false);
    }
  }

  const permissionLabel = permission === 'granted'
    ? t('mobile.settings.notifications.statusGranted')
    : permission === 'denied'
      ? t('mobile.settings.notifications.statusDenied')
      : t('mobile.settings.notifications.statusUndetermined');

  return (
    <View testID="settings-screen" style={[styles.screen, { backgroundColor: colors.background }]}>
      <View style={[styles.appBar, { backgroundColor: colors.surface, paddingTop: insets.top + space.sm,
        paddingLeft: insets.left + space.md, paddingRight: insets.right + space.md }]}>
        <Text accessibilityRole="header" style={[typeScale.headlineSmall, { color: colors.text }]}>{t('nav.settings')}</Text>
        <Text style={[typeScale.bodySmall, { color: colors.textMuted }]}>{t('mobile.settings.subtitle')}</Text>
      </View>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.content,
        { paddingLeft: insets.left + space.md, paddingRight: insets.right + space.md }]}>
        <MasterKeyWarning client={client} />

        <AppCard>
          <Text accessibilityRole="header" style={[typeScale.titleSmall, { color: colors.text }]}>{t('mobile.appearance.title')}</Text>
          <Text style={[typeScale.bodySmall, { color: colors.textMuted }]}>{t('mobile.appearance.intro')}</Text>
          <View style={styles.chips}>
            {THEME_MODES.map((value) => (
              <FilterChip key={value} testID={`theme-${value}`} label={t(THEME_LABELS[value])}
                selected={mode === value} onPress={() => setMode(value)} />
            ))}
          </View>
          <Text style={[typeScale.labelMedium, { color: colors.textMuted, marginTop: space.sm }]}>
            {t('mobile.appearance.skinTitle')}
          </Text>
          <View style={styles.chips}>
            {THEME_SKINS.map((value) => (
              <FilterChip key={value} testID={`skin-${value}`} label={t(SKIN_LABELS[value])}
                selected={skin === value} onPress={() => setSkin?.(value)} />
            ))}
          </View>
        </AppCard>

        <AppCard>
          <Text accessibilityRole="header" style={[typeScale.titleSmall, { color: colors.text }]}>{t('language.label')}</Text>
          <View style={styles.chips}>
            {LOCALES.map(({ value, labelKey }) => (
              <FilterChip key={value} testID={`locale-${value}`} label={t(labelKey)}
                selected={localePref === value} onPress={() => chooseLocale(value)} />
            ))}
          </View>
        </AppCard>

        <AppCard>
          <Text accessibilityRole="header" style={[typeScale.titleSmall, { color: colors.text }]}>{t('mobile.settings.notifications.title')}</Text>
          <Text style={[typeScale.bodySmall, { color: colors.textMuted }]}>{t('mobile.settings.notifications.body')}</Text>
          <Text testID="notification-permission" style={[typeScale.bodyMedium, { color: permission === 'granted' ? colors.success : colors.textMuted }]}>
            {permissionLabel}
          </Text>
          <View style={styles.actions}>
            {permission === 'granted' ? null : (
              <AppButton testID="notifications-enable" variant="outlined" loading={notifBusy}
                label={notifBusy ? t('mobile.settings.notifications.opening') : t('mobile.settings.notifications.enable')}
                onPress={() => void enableNotifications()} />
            )}
            <AppButton testID="notifications-open-settings" variant="text" label={t('mobile.settings.notifications.openSettings')}
              onPress={() => { Linking.openSettings().catch(() => showSnackbar({ message: t('mobile.settings.notifications.openFailed') })); }} />
          </View>
          <Text style={[typeScale.bodySmall, { color: colors.textFaint }]}>{t('mobile.settings.notifications.openSettingsHint')}</Text>
        </AppCard>

        <AppCard>
          <Text accessibilityRole="header" style={[typeScale.titleSmall, { color: colors.text }]}>{t('mobile.settings.cache.title')}</Text>
          <Text style={[typeScale.bodySmall, { color: colors.textMuted }]}>{t('mobile.settings.cache.body')}</Text>
          <AppButton testID="cache-clear" variant="outlined" loading={cacheBusy}
            label={cacheBusy ? t('mobile.settings.cache.clearing') : t('mobile.settings.cache.clear')}
            onPress={() => void clearCache()} />
        </AppCard>

        <AppCard>
          <Text accessibilityRole="header" style={[typeScale.titleSmall, { color: colors.text }]}>{t('mobile.settings.backup.title')}</Text>
          <Text style={[typeScale.bodySmall, { color: colors.textMuted }]}>{t('mobile.settings.backup.body')}</Text>
        </AppCard>

        <AccountSecuritySection client={client} serverUrl={serverUrl} username={username}
          onUsernameChanged={setUsername} initialTotpOpen={initialTotpOpen}
          initialTotpRecoveryCodes={initialTotpRecoveryCodes} initialRevokeAllOpen={initialRevokeAllOpen} />

        <AiAndRulesSection client={client} />
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  appBar: { gap: space.xs, paddingBottom: space.md },
  content: { gap: space.md, paddingTop: space.md, paddingBottom: space.xxl },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  actions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm },
});
