import { createNativeStackNavigator, type NativeStackScreenProps } from '@react-navigation/native-stack';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { UnifoldClient } from '@unifold/shared';

import { RouteSnackbar } from '../../components/RouteSnackbar';
import { useAuthStore } from '../../auth/authStore';
import { t, type MobileTranslationKey } from '../../i18n/mobileI18n';
import { AccountsView } from '../AccountsView';
import { AgentTokensView } from '../AgentTokensView';
import { AuditLogsView } from '../AuditLogsView';
import { SettingsScreen, type SettingsSectionId } from '../SettingsScreen';
import { SettingsDetailsScreen, type SettingsDetailsScreenProps } from './SettingsDetailsScreen';
import { useTheme, useHeadingStyle } from '../../theme/ThemeProvider';
import { typeScale } from '../../theme/typography';


export type SettingsStackParamList = { Directory: undefined; Section: { id: SettingsSectionId } };
const Stack = createNativeStackNavigator<SettingsStackParamList>();

export interface SettingsNavigatorProps {
  client?: UnifoldClient | null;
  serverUrl?: string;
  username?: string;
  initialSection?: SettingsSectionId;
  onAddAccount: () => void;
}

const TITLES: Record<SettingsSectionId, MobileTranslationKey> = {
  accounts: 'mobile.settings.directory.accounts', security: 'mobile.settings.directory.security',
  appearance: 'mobile.settings.directory.appearance', notifications: 'mobile.settings.directory.notifications',
  ai: 'mobile.settings.directory.ai', tokens: 'mobile.settings.directory.tokens', audit: 'mobile.settings.directory.audit',
  storage: 'mobile.settings.directory.storage', about: 'mobile.settings.directory.about',
};

/** 设置二级堆栈：系统返回和顶栏返回共享原生栈状态。 */
export function SettingsNavigator({ client: injected, serverUrl, username, initialSection, onAddAccount }: SettingsNavigatorProps) {
  const { i18n } = useTranslation();
  const storeClient = useAuthStore((state) => state.client);
  const storeUrl = useAuthStore((state) => state.serverUrl);
  const storeUsername = useAuthStore((state) => state.username);
  const client = injected === undefined ? storeClient : injected;
  const colors = useTheme().colors;
  const headingStyle = useHeadingStyle();
  const options = useMemo(() => ({ headerStyle: { backgroundColor: colors.surface }, headerTintColor: colors.text,
    headerTitleStyle: { ...headingStyle(typeScale.titleLarge, t('mobile.nav.me')), color: colors.text }, contentStyle: { backgroundColor: colors.background } }), [colors, headingStyle, i18n.language]);
  const start = initialSection ? 'Section' : 'Directory';
  return (
    <Stack.Navigator initialRouteName={start} screenOptions={options} screenLayout={({ children }) => <RouteSnackbar aboveTabBar>{children}</RouteSnackbar>}>
      <Stack.Screen name="Directory" options={{ title: t('mobile.nav.me') }}>
        {({ navigation }) => <SettingsScreen client={client} onOpenSection={(id) => navigation.navigate('Section', { id })} />}
      </Stack.Screen>
      <Stack.Screen name="Section" initialParams={initialSection ? { id: initialSection } : undefined} options={({ route }) => ({ title: t(TITLES[route.params.id]) })}>
        {({ route }: NativeStackScreenProps<SettingsStackParamList, 'Section'>) => {
          const id = route.params.id;
          if (id === 'accounts') return <AccountsView client={client} onAddAccount={onAddAccount} />;
          if (id === 'tokens') return <AgentTokensView client={client} serverUrl={serverUrl ?? storeUrl} />;
          if (id === 'audit') return <AuditLogsView client={client} />;
          const detailsProps: Omit<SettingsDetailsScreenProps, 'section'> = { client, serverUrl: serverUrl ?? storeUrl, username: username ?? storeUsername };
          return <SettingsDetailsScreen key={id} {...detailsProps} section={id} />;
        }}
      </Stack.Screen>
    </Stack.Navigator>
  );
}
