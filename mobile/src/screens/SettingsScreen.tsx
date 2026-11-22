import { ScrollView, Pressable, StyleSheet, Text, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Bell, ChevronRight, Database, FileText, Info, KeyRound, Mail, Palette, Shield, Sparkles } from 'lucide-react-native';

import type { UnifoldClient } from '@unifold/shared';
import { useAuthStore } from '../auth/authStore';
import { t, type MobileTranslationKey } from '../i18n/mobileI18n';
import { useTheme } from '../theme/ThemeProvider';
import { MIN_TOUCH_SIZE, radius, space, type ThemeMode } from '../theme/tokens';
import { typeScale } from '../theme/typography';

export type SettingsSectionId = 'accounts' | 'security' | 'appearance' | 'notifications' | 'ai' | 'tokens' | 'audit' | 'storage' | 'about';

export interface SettingsScreenProps {
  client?: UnifoldClient | null;
  serverUrl?: string;
  username?: string;
  onOpenSection: (section: SettingsSectionId) => void;
  initialTotpOpen?: boolean;
  initialTotpRecoveryCodes?: readonly string[];
  initialRevokeAllOpen?: boolean;
}

const MODE_LABELS: Record<ThemeMode, MobileTranslationKey> = {
  system: 'mobile.appearance.system', light: 'mobile.appearance.porcelain', cream: 'mobile.appearance.porcelain', dark: 'mobile.appearance.inkGlaze',
};

const SECTIONS: { id: SettingsSectionId; icon: typeof Mail; title: MobileTranslationKey; summary: MobileTranslationKey }[] = [
  { id: 'accounts', icon: Mail, title: 'mobile.settings.directory.accounts', summary: 'mobile.settings.directory.accountsSummary' },
  { id: 'security', icon: Shield, title: 'mobile.settings.directory.security', summary: 'mobile.settings.directory.securitySummary' },
  { id: 'appearance', icon: Palette, title: 'mobile.settings.directory.appearance', summary: 'mobile.settings.directory.appearanceSummary' },
  { id: 'notifications', icon: Bell, title: 'mobile.settings.directory.notifications', summary: 'mobile.settings.directory.notificationsSummary' },
  { id: 'ai', icon: Sparkles, title: 'mobile.settings.directory.ai', summary: 'mobile.settings.directory.aiSummary' },
  { id: 'tokens', icon: KeyRound, title: 'mobile.settings.directory.tokens', summary: 'mobile.settings.directory.tokensSummary' },
  { id: 'audit', icon: FileText, title: 'mobile.settings.directory.audit', summary: 'mobile.settings.directory.auditSummary' },
  { id: 'storage', icon: Database, title: 'mobile.settings.directory.storage', summary: 'mobile.settings.directory.storageSummary' },
  { id: 'about', icon: Info, title: 'mobile.settings.directory.about', summary: 'mobile.settings.directory.version' },
];

/** 设置一级目录：所有分组统一通过根导航压入对应二级页。 */
export function SettingsScreen({ client: injected, onOpenSection }: SettingsScreenProps) {
  useTranslation();
  const { colors, mode } = useTheme();
  const insets = useSafeAreaInsets();
  const stored = useAuthStore((state) => state.client);
  const client = injected === undefined ? stored : injected;
  const accounts = useQuery({ queryKey: ['accounts'], enabled: client !== null, queryFn: async () => client ? (await client.listAccounts()).accounts : [] });
  const rows = SECTIONS.map((section) => ({ ...section,
    summaryText: section.id === 'accounts' ? t('mobile.settings.directory.accountsCount', { count: accounts.data?.length ?? 0 })
      : section.id === 'appearance' ? t('mobile.settings.directory.appearanceSummary', { mode: t(MODE_LABELS[mode]) })
      : section.id === 'about' ? t(section.summary, { version: '0.1.0' }) : t(section.summary) }));

  const groups: { id: string; title: MobileTranslationKey; sections: SettingsSectionId[] }[] = [
    { id: 'mail-ai', title: 'mobile.settings.groupMailAi', sections: ['accounts', 'ai', 'tokens', 'audit'] },
    { id: 'prefs', title: 'mobile.settings.groupPrefs', sections: ['appearance', 'notifications'] },
    { id: 'system', title: 'mobile.settings.groupSystem', sections: ['security', 'storage', 'about'] },
  ];
  return (
    <View testID="settings-screen" style={[styles.screen, { backgroundColor: colors.background }]}>
      <ScrollView contentContainerStyle={[styles.list, { paddingTop: space.md, paddingBottom: insets.bottom + space.md }]}>
        {groups.map((group) => <View key={group.id} testID={`settings-group-${group.id}`} style={styles.group}>
          <Text accessibilityRole="header" style={[typeScale.labelMedium, { color: colors.textFaint }]}>{t(group.title)}</Text>
          <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.rim }]}>
          {group.sections.map((id, index) => {
            const item = rows.find((row) => row.id === id)!;
            const Icon = item.icon;
            return (
              <Pressable key={item.id} testID={`settings-section-${item.id}`} accessibilityRole="button"
                accessibilityLabel={`${t(item.title)}. ${item.summaryText}`} onPress={() => onOpenSection(item.id)}
                style={({ pressed }) => [styles.row, { backgroundColor: pressed ? colors.surfaceVariant : colors.surface, borderTopColor: colors.outline, borderTopWidth: index === 0 ? 0 : StyleSheet.hairlineWidth }]}>
                <Icon size={22} strokeWidth={1.75} color={colors.textMuted} />
                <View style={styles.copy}>
                  <Text style={[typeScale.titleSmall, { color: colors.text }]}>{t(item.title)}</Text>
                  <Text style={[typeScale.bodySmall, { color: colors.textMuted }]}>{item.summaryText}</Text>
                </View>
                <ChevronRight size={20} color={colors.textFaint} />
              </Pressable>
            );
          })}
          </View>
        </View>)}
        <Pressable testID="logout-local" accessibilityRole="button" accessibilityLabel={t('mobile.settings.directory.logout')}
          onPress={() => { void useAuthStore.getState().logout(); }}
          style={[styles.logoutButton, styles.card, { backgroundColor: colors.surface, borderColor: colors.rim }]}>
          <Text style={[typeScale.labelLarge, { color: colors.destructive }]}>{t('mobile.settings.directory.logout')}</Text>
        </Pressable>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  list: { paddingHorizontal: space.md },
  row: { minHeight: Math.max(56, MIN_TOUCH_SIZE), flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.md, paddingVertical: space.sm },
  group: { gap: space.sm, marginBottom: space.lg },
  card: { borderRadius: radius.card, borderWidth: 1, overflow: 'hidden' },
  copy: { flex: 1, gap: space.xs },
  logoutButton: { minHeight: MIN_TOUCH_SIZE, justifyContent: 'center', alignItems: 'center', paddingHorizontal: space.md, marginTop: space.md },
});
