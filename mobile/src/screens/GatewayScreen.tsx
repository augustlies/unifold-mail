import { M3Card } from '../components/m3/M3Card';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { ChevronRight, FileText, KeyRound, Mail } from 'lucide-react-native';
import { useTranslation } from 'react-i18next';
import type { UnifoldClient } from '@unifold/shared';

import { RouteSnackbar } from '../components/RouteSnackbar';
import { t, type MobileTranslationKey } from '../i18n/mobileI18n';
import { useTheme, useHeadingStyle } from '../theme/ThemeProvider';
import { MIN_TOUCH_SIZE, space } from '../theme/tokens';
import { typeScale } from '../theme/typography';
import { AccountsView } from './AccountsView';
import { AgentTokensView } from './AgentTokensView';
import { AuditLogsView } from './AuditLogsView';

export interface GatewayScreenProps {
  client?: UnifoldClient | null;
  serverUrl?: string;
  initialTab?: 'tokens' | 'accounts' | 'audit';
  onAddAccount?: () => void;
  initialExpandedAuditId?: number;
}

type GatewayStackParams = { Directory: undefined; Section: { id: 'accounts' | 'tokens' | 'audit' } };
const Stack = createNativeStackNavigator<GatewayStackParams>();
const SECTIONS: { id: 'accounts' | 'tokens' | 'audit'; title: MobileTranslationKey; summary: MobileTranslationKey; icon: typeof Mail }[] = [
  { id: 'accounts', title: 'mobile.gateway.tabAccounts', summary: 'mobile.gateway.accountsSummary', icon: Mail },
  { id: 'tokens', title: 'mobile.gateway.tabTokens', summary: 'mobile.gateway.tokensSummary', icon: KeyRound },
  { id: 'audit', title: 'mobile.gateway.tabAudit', summary: 'mobile.gateway.auditSummary', icon: FileText },
] as const;

/** 控制台一级目录与原生二级页堆栈。 */
export function GatewayScreen({ client, serverUrl, initialTab, onAddAccount, initialExpandedAuditId }: GatewayScreenProps) {
  useTranslation();
  const { colors } = useTheme();
  const headingStyle = useHeadingStyle();
  const screenTitle = t('mobile.nav.gateway');
  return (
    <Stack.Navigator initialRouteName={initialTab ? 'Section' : 'Directory'} screenLayout={({ children }) => <RouteSnackbar aboveTabBar>{children}</RouteSnackbar>} screenOptions={{
      headerStyle: { backgroundColor: colors.surface }, headerTintColor: colors.text,
      headerTitleStyle: { ...headingStyle(typeScale.titleLarge, screenTitle), color: colors.text }, contentStyle: { backgroundColor: colors.background },
    }}>
      <Stack.Screen name="Directory" options={{ title: t('mobile.nav.gateway') }}>
        {({ navigation }) => <View testID="gateway-screen" style={[styles.screen, { backgroundColor: colors.background }]}>
          {SECTIONS.map(({ id, title, summary, icon: Icon }) => (
            <M3Card key={id} variant="elevated" padding={0}><Pressable testID={`gateway-section-${id}`} accessibilityRole="button"
              accessibilityLabel={`${t(title)}. ${t(summary)}`} onPress={() => navigation.navigate('Section', { id })}
              style={({ pressed }) => [styles.row, { backgroundColor: pressed ? colors.surfaceVariant : 'transparent', borderBottomColor: colors.outline }]}>
              <Icon size={22} color={colors.textMuted} strokeWidth={1.75} />
              <View style={styles.copy}><Text style={[typeScale.titleSmall, { color: colors.text }]}>{t(title)}</Text>
                <Text style={[typeScale.bodySmall, { color: colors.textMuted }]}>{t(summary)}</Text></View>
              <ChevronRight size={20} color={colors.textFaint} />
            </Pressable></M3Card>
          ))}
        </View>}
      </Stack.Screen>
      <Stack.Screen name="Section" initialParams={initialTab ? { id: initialTab } : undefined} options={({ route }) => ({ title: t(SECTIONS.find((item) => item.id === route.params.id)?.title ?? 'mobile.nav.gateway') })}>
        {({ route }) => route.params.id === 'accounts'
          ? <AccountsView client={client} onAddAccount={onAddAccount ?? (() => undefined)} />
          : route.params.id === 'tokens' ? <AgentTokensView client={client} serverUrl={serverUrl} />
            : <AuditLogsView client={client} initialExpandedId={initialExpandedAuditId} />}
      </Stack.Screen>
    </Stack.Navigator>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, gap: space.sm, paddingHorizontal: space.md, paddingTop: space.md },
  row: { minHeight: Math.max(56, MIN_TOUCH_SIZE), flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.md, paddingVertical: space.sm, borderBottomWidth: StyleSheet.hairlineWidth },
  copy: { flex: 1, gap: space.xs },
});
