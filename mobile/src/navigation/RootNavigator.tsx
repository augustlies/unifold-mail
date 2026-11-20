/**
 * 归一（Unifold）安卓根导航。
 *
 * 登录状态机（`auth/authStore.ts`）驱动三种画面：`checking` 启动校验页、
 * `anonymous` / `totp_required` 登录页、`authenticated` 主壳。主壳是一层原生堆栈
 * （`Main`）+ `AdaptiveScaffold`：深链 `unifold://<目的地>` 由 `linkingConfig` 带进
 * `Main.tab`，非法值退回收件箱；后续功能页往这层堆栈里注册即可（底部导航不压栈，
 * 系统返回键的「先回收件箱、根页退出」由 `AdaptiveScaffold` 负责）。收件箱点行时窄屏把
 * `ThreadDetail` 压栈，宽屏（≥840dp）不压栈、直接把阅读页嵌进右侧窗格。
 * 导航主题跟随 `useTheme()`，深浅色与 App 其余部分一致。控制台「邮箱账号」页的「添加邮箱」
 * 压栈到 `AddAccount` 三步向导，同一屏也接 `unifold://oauth2/callback` 深链。
 */
import { NavigationContainer, type Theme } from '@react-navigation/native';
import { createNativeStackNavigator, type NativeStackScreenProps } from '@react-navigation/native-stack';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { SafeAreaInsetsContext, useSafeAreaInsets } from 'react-native-safe-area-context';

import { useAuthStore, type AuthStore } from '../auth/authStore';
import { type InboxSelection } from '../components/AccountFolderSheet';
import { BrandMark } from '../components/BrandMark';
import { OfflineBannerView, useOfflineBannerVisible } from '../components/OfflineBanner';
import { RouteSnackbar } from '../components/RouteSnackbar';
import { t } from '../i18n/mobileI18n';
import { AddAccountScreen } from '../screens/AddAccountScreen';
import { DraftsScreen } from '../screens/DraftsScreen';
import { ApprovalsScreen } from '../screens/ApprovalsScreen';
import { ComposeScreen, type ComposeMode } from '../screens/ComposeScreen';
import { GatewayScreen } from '../screens/GatewayScreen';
import { LoginScreen } from '../screens/LoginScreen';
import { MailboxHomeScreen } from '../screens/MailboxHomeScreen';
import { OtpListScreen } from '../screens/OtpListScreen';
import { SearchScreen } from '../screens/SearchScreen';
import { SettingsNavigator } from '../screens/settings/SettingsNavigator';
import { ThreadDetailScreen } from '../screens/ThreadDetailScreen';
import { useHeadingStyle, useTheme } from '../theme/ThemeProvider';
import { space } from '../theme/tokens';
import { fontFamily, typeScale } from '../theme/typography';
import { AdaptiveScaffold, MAIN_TAB_ITEMS, useWideLayout } from './AdaptiveScaffold';
import { isMainTabId, linkingConfig, markNavigationReady, type MainTabId, type RootStackParamList } from './types';

const Stack = createNativeStackNavigator<RootStackParamList>();

/** 启动校验：品牌 + 转圈，避免登录页闪一下再跳走。 */
function StartupSplash() {
  const { colors } = useTheme();
  const headingStyle = useHeadingStyle();
  const insets = useSafeAreaInsets();
  return (
    <View testID="startup-splash" style={[styles.splash, { backgroundColor: colors.background, paddingTop: insets.top, paddingBottom: insets.bottom }]}>
      <BrandMark size={64} />
      <Text style={[headingStyle(typeScale.titleMedium, t('app.brand')), { color: colors.text, marginTop: space.md }]}>{t('app.brand')}</Text>
      <ActivityIndicator color={colors.accent} style={styles.spinner} />
      <Text style={[typeScale.bodySmall, { color: colors.textMuted, marginTop: space.sm }]}>{t('login.checking')}</Text>
    </View>
  );
}

/** 主目的地内容占位：后续卡把真实页面填进对应槽位。 */
function TabPlaceholder({ tab }: { tab: MainTabId }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const wide = useWideLayout();
  const item = MAIN_TAB_ITEMS.find((entry) => entry.id === tab) ?? MAIN_TAB_ITEMS[0];
  const Icon = item.icon;
  return (
    <View
      testID={`tab-screen-${tab}`}
      style={[styles.screen, { paddingTop: insets.top + space.md, paddingLeft: insets.left + space.lg, paddingRight: insets.right + space.lg }]}
    >
      <View style={styles.header}>
        {wide ? null : <BrandMark size={24} />}
        <Text accessibilityRole="header" style={[typeScale.headlineSmall, { color: colors.text }]}>
          {t(item.labelKey)}
        </Text>
      </View>
      <View style={styles.placeholder}>
        <Icon size={28} strokeWidth={1.5} color={colors.textFaint} />
        <Text style={[typeScale.bodyMedium, { color: colors.textMuted, marginTop: space.sm, textAlign: 'center' }]}>
          {t('mobile.nav.placeholder')}
        </Text>
      </View>
    </View>
  );
}

/** 深链 `unifold://approvals?approvalId=` 带进来的审批单 id（`Main` 参数表里没有声明的可选查询参数）。 */
function approvalIdOf(params: RootStackParamList['Main']): string | undefined {
  const value = (params as { approvalId?: unknown } | undefined)?.approvalId;
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

/** 主壳：持有当前目的地，深链参数变化时跟过去；顶栏搜索压栈到 `Search`。 */
function MainShell({ route, navigation }: NativeStackScreenProps<RootStackParamList, 'Main'>) {
  const requested = route.params?.tab;
  const [tab, setTab] = useState<MainTabId>(isMainTabId(requested) ? requested : 'inbox');
  const inboxSelection = useMemo<InboxSelection>(() => {
    const folder = route.params?.folder;
    const knownRoles = ['inbox', 'sent', 'drafts', 'starred', 'archive', 'junk', 'trash', 'all', 'important'];
    return {
      accountId: route.params?.accountId ?? null,
      folderRole: folder && knownRoles.includes(folder) ? folder : 'inbox',
      ...(folder && !knownRoles.includes(folder) ? { folderId: folder } : {}),
    };
  }, [route.params?.accountId, route.params?.folder]);
  useEffect(() => {
    if (isMainTabId(requested)) setTab(requested);
  }, [requested]);
  const handleSelectTab = useCallback(
    (next: MainTabId) => {
      if (next === 'inbox' && tab === 'inbox') {
        navigation.setParams({ tab: 'inbox', accountId: undefined, folder: undefined });
        return;
      }
      setTab(next);
    },
    [navigation, tab],
  );
  const openSearch = useCallback(
    (accountId?: string) => navigation.navigate('Search', accountId ? { accountId } : undefined),
    [navigation],
  );
  const openCompose = useCallback(() => navigation.navigate('Compose', { mode: 'new' }), [navigation]);
  const openDrafts = useCallback(() => navigation.navigate('Drafts'), [navigation]);
  const openAddAccount = useCallback(() => navigation.navigate('AddAccount'), [navigation]);
  const openOtp = useCallback(() => navigation.navigate('OtpList'), [navigation]);
  // 窄屏点行压栈阅读页；宽屏由 InboxScreen 自己在右栏内嵌，不压栈。
  const openThread = useCallback(
    (threadId: string, category?: RootStackParamList['ThreadDetail']['category']) =>
      navigation.navigate('ThreadDetail', category ? { threadId, category } : { threadId }),
    [navigation],
  );
  const openComposeMessage = useCallback(
    (mode: ComposeMode, messageId: string) => navigation.navigate('Compose', { mode, messageId }),
    [navigation],
  );
  return (
    <RouteSnackbar aboveTabBar enabled={tab !== 'settings' && tab !== 'gateway'}>
      <AdaptiveScaffold activeTab={tab} onSelectTab={handleSelectTab}>
        {tab === 'inbox' ? (
          <MailboxHomeScreen initialSelection={inboxSelection} onSearch={openSearch} onOpenOtp={openOtp} onCompose={openCompose} onAddAccount={openAddAccount} onOpenDrafts={openDrafts} onOpenThread={openThread} onComposeMessage={openComposeMessage} />
        ) : tab === 'approvals' ? (
          <ApprovalsScreen key={approvalIdOf(route.params) ?? 'approvals'} approvalId={approvalIdOf(route.params)} />
        ) : tab === 'gateway' ? (
          <GatewayScreen onAddAccount={openAddAccount} />
        ) : tab === 'settings' ? (
          <SettingsNavigator onAddAccount={openAddAccount} />
        ) : (
          <TabPlaceholder tab={tab} />
        )}
      </AdaptiveScaffold>
    </RouteSnackbar>
  );
}

/** 对话串阅读页：返回按钮与系统返回手势都走原生堆栈 `goBack`。 */
function ThreadRoute({ route, navigation }: NativeStackScreenProps<RootStackParamList, 'ThreadDetail'>) {
  return <ThreadDetailScreen threadId={route.params.threadId} category={route.params.category} onBack={navigation.goBack} onCompose={(mode, messageId) => navigation.navigate('Compose', { mode, messageId })} />;
}

function ComposeRoute({ route, navigation }: NativeStackScreenProps<RootStackParamList, 'Compose'>) {
  return <ComposeScreen mode={route.params.mode} messageId={route.params.messageId} draftId={route.params.draftId} onClose={navigation.goBack} />;
}
function DraftsRoute({ navigation }: NativeStackScreenProps<RootStackParamList, 'Drafts'>) {
  return <DraftsScreen onBack={navigation.goBack} onEdit={(id) => navigation.navigate('Compose', { mode: 'new', draftId: id })} />;
}

/** 添加邮箱向导：返回按钮与系统返回手势都走原生堆栈 `goBack`（向导内部逐级退步自己处理）。 */
function AddAccountRoute({ navigation }: NativeStackScreenProps<RootStackParamList, 'AddAccount'>) {
  return <AddAccountScreen navigation={navigation} />;
}

/** 搜索页：顶栏返回按钮与系统返回手势都走原生堆栈 `goBack`（不自己猜历史）。 */
function SearchRoute({ route, navigation }: NativeStackScreenProps<RootStackParamList, 'Search'>) {
  return (
    <SearchScreen
      initialAccountId={route.params?.accountId ?? null}
      onBack={navigation.goBack}
      onOpenThread={(threadId) => navigation.navigate('ThreadDetail', { threadId })}
    />
  );
}

function OtpRoute({ navigation }: NativeStackScreenProps<RootStackParamList, 'OtpList'>) {
  return <OtpListScreen onBack={navigation.goBack} onOpenThread={(threadId) => navigation.navigate('ThreadDetail', { threadId })} />;
}

/** 导航容器主题：颜色取语义令牌，字族取主题字阶（M3 的 regular/medium/bold/heavy）。 */
function useNavigationTheme(): Theme {
  const { colors, scheme } = useTheme();
  return useMemo<Theme>(
    () => ({
      dark: scheme === 'dark',
      colors: {
        primary: colors.accent,
        background: colors.background,
        card: colors.background,
        text: colors.text,
        border: colors.outline,
        notification: colors.accent,
      },
      fonts: {
        regular: { fontFamily: fontFamily.sans, fontWeight: '400' },
        medium: { fontFamily: fontFamily.sans, fontWeight: '500' },
        bold: { fontFamily: fontFamily.sans, fontWeight: '600' },
        heavy: { fontFamily: fontFamily.serif, fontWeight: '700' },
      },
    }),
    [colors, scheme],
  );
}

export interface RootNavigatorProps {
  /** 登录状态机；缺省用 App 全局那一个（测试与预览可注入）。 */
  store?: AuthStore;
}

/**
 * 登录后的导航壳：离线提示条贴在顶部（压栈的阅读页也看得到）；提示条可见时它自己吃掉
 * 状态栏 inset，这里把内容区的 `top` 归零，避免出现双层留白。
 */
function AuthenticatedShell({ theme }: { theme: Theme }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const bannerVisible = useOfflineBannerVisible();
  const contentInsets = useMemo(() => (bannerVisible ? { ...insets, top: 0 } : insets), [bannerVisible, insets]);
  return (
    <View style={[styles.shell, { backgroundColor: colors.background }]}>
      <OfflineBannerView visible={bannerVisible} />
      <SafeAreaInsetsContext.Provider value={contentInsets}>
        <NavigationContainer theme={theme} linking={linkingConfig} onReady={() => markNavigationReady(true)}>
          <Stack.Navigator screenLayout={({ children, route }) => route.name === 'Main' ? children : <RouteSnackbar>{children}</RouteSnackbar>}
            screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background } }}>
            <Stack.Screen name="Main" component={MainShell} />
            <Stack.Screen name="Search" component={SearchRoute} />
            <Stack.Screen name="OtpList" component={OtpRoute} />
            <Stack.Screen name="ThreadDetail" component={ThreadRoute} />
            <Stack.Screen name="Compose" component={ComposeRoute} />
            <Stack.Screen name="Drafts" component={DraftsRoute} />
            <Stack.Screen name="AddAccount" component={AddAccountRoute} />
          </Stack.Navigator>
        </NavigationContainer>
      </SafeAreaInsetsContext.Provider>
    </View>
  );
}

export function RootNavigator({ store }: RootNavigatorProps) {
  // 无条件调用同一个 hook：注入的 store 只决定读哪一份状态，不改变 hook 顺序。
  const activeStore = store ?? useAuthStore;
  const phase = activeStore((state) => state.phase);
  const theme = useNavigationTheme();

  useEffect(() => {
    if (phase !== 'authenticated') markNavigationReady(false);
  }, [phase]);

  if (phase === 'checking') return <StartupSplash />;
  if (phase !== 'authenticated') return <LoginScreen store={activeStore} />;
  return <AuthenticatedShell theme={theme} />;
}

const styles = StyleSheet.create({
  splash: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: space.lg },
  spinner: { marginTop: space.lg },
  shell: { flex: 1 },
  screen: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  placeholder: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingBottom: space.xxl },
});
