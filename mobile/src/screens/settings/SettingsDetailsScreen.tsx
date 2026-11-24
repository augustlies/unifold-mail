import { M3Button } from '../../components/m3/M3Button';
import { M3FilterChip } from '../../components/m3/M3FilterChip';
import { M3Card } from '../../components/m3/M3Card';
/**
 * 归一（Unifold）安卓「设置」页（M9-T15）。
 *
 * 顺序：主密钥未备份警告（置顶）→ 外观（跟随系统 / 白瓷 / 墨釉）→ 界面语言 →
 * 通知权限与系统通知设置 → 离线缓存 → 备份说明 → 账户安全 → AI 与发件人规则。
 * 外观与语言即时生效：外观直接调 `setMode`，语言先应用本机偏好再同步
 * `updatePreferences`。通知权限、缓存清理都只动本机；危险操作在账户安全分区里二次确认。
 */
import { useEffect, useState } from 'react';
import { Linking, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { UnifoldClient } from '@unifold/shared';
import type { LocalePreference } from '@unifold/shared/i18n';
import type { SettingsSectionId } from '../SettingsScreen';

import { useAuthStore } from '../../auth/authStore';
import { AccountSecuritySection, MasterKeyWarning } from '../../components/AccountSecuritySection';
import { AiAndRulesSection } from '../../components/AiAndRulesSection';
import { showSnackbar } from '../../components/SnackbarHost';
import { chooseLocalePreference, useLocalePreference } from '../../i18n/localePreferences';
import { t, type MobileTranslationKey } from '../../i18n/mobileI18n';
import {
  currentMobileNotificationPermission,
  requestMobileNotificationPermission,
  type MobileNotificationPermission,
} from '../../notifications/mobileNotifications';
import { resetLocalMailCache } from '../../offline/queryPersistence';
import { useTheme } from '../../theme/ThemeProvider';
import { space, THEME_MODES, THEME_SKINS, type ThemeMode, type ThemeSkin } from '../../theme/tokens';
import { typeScale } from '../../theme/typography';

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

export interface SettingsDetailsScreenProps {
  client?: UnifoldClient | null;
  serverUrl?: string;
  username?: string;
  section: SettingsSectionId;
  initialTotpOpen?: boolean;
  initialTotpRecoveryCodes?: readonly string[];
  initialRevokeAllOpen?: boolean;
}

/** 设置分组二级页：按分组挂载现有控件，不改安全、AI 或缓存交互。 */
export function SettingsDetailsScreen({ client: injected, serverUrl: serverUrlProp, username: usernameProp, section,
  initialTotpOpen, initialTotpRecoveryCodes, initialRevokeAllOpen }: SettingsDetailsScreenProps) {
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
  const localePref = useLocalePreference();
  const [permission, setPermission] = useState<MobileNotificationPermission>('undetermined');
  const [notifBusy, setNotifBusy] = useState(false);
  const [cacheBusy, setCacheBusy] = useState(false);

  useEffect(() => setUsername(usernameProp ?? storeUsername), [usernameProp, storeUsername]);

  useEffect(() => {
    if (section && section !== 'notifications') return;
    let active = true;
    currentMobileNotificationPermission()
      .then((value) => { if (active) setPermission(value); })
      .catch(() => {});
    return () => { active = false; };
  }, [section]);

  function chooseLocale(next: LocalePreference) {
    void chooseLocalePreference(client, next).catch(() => showSnackbar({ message: t('mobile.settings.languageSaveFailed') }));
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
      await resetLocalMailCache(queryClient);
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
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.content,
        { paddingLeft: insets.left + space.md, paddingRight: insets.right + space.md, paddingBottom: insets.bottom + space.xxl }]}>
        {section === 'security' ? <MasterKeyWarning client={client} /> : null}

        {section === 'appearance' ? <>
        <M3Card variant="elevated">
          <Text accessibilityRole="header" style={[typeScale.titleSmall, { color: colors.text }]}>{t('mobile.appearance.title')}</Text>
          <Text style={[typeScale.bodySmall, { color: colors.textMuted }]}>{t('mobile.appearance.intro')}</Text>
          <View style={styles.chips}>
            {THEME_MODES.map((value) => (
              <M3FilterChip key={value} testID={`theme-${value}`} label={t(THEME_LABELS[value])}
                selected={mode === value} onPress={() => setMode(value)} />
            ))}
          </View>
          <Text style={[typeScale.labelMedium, { color: colors.textMuted, marginTop: space.sm }]}>
            {t('mobile.appearance.skinTitle')}
          </Text>
          <View style={styles.chips}>
            {THEME_SKINS.map((value) => (
              <M3FilterChip key={value} testID={`skin-${value}`} label={t(SKIN_LABELS[value])}
                selected={skin === value} onPress={() => setSkin?.(value)} />
            ))}
          </View>
        </M3Card>

        <M3Card variant="elevated">
          <Text accessibilityRole="header" style={[typeScale.titleSmall, { color: colors.text }]}>{t('language.label')}</Text>
          <View style={styles.chips}>
            {LOCALES.map(({ value, labelKey }) => (
              <M3FilterChip key={value} testID={`locale-${value}`} label={t(labelKey)}
                selected={localePref === value} onPress={() => chooseLocale(value)} />
            ))}
          </View>
        </M3Card>
        </> : null}

        {section === 'notifications' ? <M3Card variant="elevated">
          <Text accessibilityRole="header" style={[typeScale.titleSmall, { color: colors.text }]}>{t('mobile.settings.notifications.title')}</Text>
          <Text style={[typeScale.bodySmall, { color: colors.textMuted }]}>{t('mobile.settings.notifications.body')}</Text>
          <Text testID="notification-permission" style={[typeScale.bodyMedium, { color: permission === 'granted' ? colors.success : colors.textMuted }]}>
            {permissionLabel}
          </Text>
          <View style={styles.actions}>
            {permission === 'granted' ? null : (
              <M3Button testID="notifications-enable" variant="outlined" busy={notifBusy}
                label={notifBusy ? t('mobile.settings.notifications.opening') : t('mobile.settings.notifications.enable')}
                onPress={() => void enableNotifications()} />
            )}
            <M3Button testID="notifications-open-settings" variant="text" label={t('mobile.settings.notifications.openSettings')}
              onPress={() => { Linking.openSettings().catch(() => showSnackbar({ message: t('mobile.settings.notifications.openFailed') })); }} />
          </View>
          <Text style={[typeScale.bodySmall, { color: colors.textFaint }]}>{t('mobile.settings.notifications.openSettingsHint')}</Text>
        </M3Card> : null}

        {section === 'storage' ? <>
        <M3Card variant="elevated">
          <Text style={[typeScale.bodySmall, { color: colors.textMuted }]}>{t('mobile.settings.cache.body')}</Text>
          <M3Button testID="cache-clear" variant="outlined" busy={cacheBusy}
            label={cacheBusy ? t('mobile.settings.cache.clearing') : t('mobile.settings.cache.clear')}
            onPress={() => void clearCache()} />
        </M3Card>

        <M3Card variant="elevated">
          <Text accessibilityRole="header" style={[typeScale.titleSmall, { color: colors.text }]}>{t('mobile.settings.backup.title')}</Text>
          <Text style={[typeScale.bodySmall, { color: colors.textMuted }]}>{t('mobile.settings.backup.body')}</Text>
        </M3Card>
        </> : null}

        {section === 'security' ? <AccountSecuritySection client={client} serverUrl={serverUrl} username={username}
          onUsernameChanged={setUsername} initialTotpOpen={initialTotpOpen}
          initialTotpRecoveryCodes={initialTotpRecoveryCodes} initialRevokeAllOpen={initialRevokeAllOpen} /> : null}
        {section === 'about' ? <M3Card variant="elevated"><Text style={[typeScale.bodyMedium, { color: colors.text }]}>{t('mobile.settings.directory.version', { version: '0.1.0' })}</Text></M3Card> : null}
        {section === 'ai' ? <AiAndRulesSection client={client} /> : null}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { gap: space.md, paddingTop: space.md, paddingBottom: space.xxl },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  actions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm },
});
