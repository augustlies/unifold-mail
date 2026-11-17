/**
 * 归一（Unifold）安卓控制台外壳（M9-T10）。
 *
 * 顶栏「控制台」+ 一句说明，下面一排二级标签（AI 钥匙 / 邮箱账号 / 审计日志），前两个已挂
 * `AgentTokensView` 与 `AccountsView`；审计日志先显示统一的「建设中」占位，后续卡直接替换该分支。
 * 标签整行 ≥48dp，选中态是主色下划线 + 主色文字，并用 `accessibilityState.selected` 报给读屏，
 * 不只靠颜色区分。
 */
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { ScrollText } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { UnifoldClient } from '@unifold/shared';

import { t, type MobileTranslationKey } from '../i18n/mobileI18n';
import { useTheme } from '../theme/ThemeProvider';
import { MIN_TOUCH_SIZE, space } from '../theme/tokens';
import { typeScale } from '../theme/typography';
import { AccountsView } from './AccountsView';
import { AgentTokensView } from './AgentTokensView';

type GatewayTab = 'tokens' | 'accounts' | 'audit';
const TABS: { id: GatewayTab; labelKey: MobileTranslationKey }[] = [
  { id: 'tokens', labelKey: 'mobile.gateway.tabTokens' },
  { id: 'accounts', labelKey: 'mobile.gateway.tabAccounts' },
  { id: 'audit', labelKey: 'mobile.gateway.tabAudit' },
];

export interface GatewayScreenProps {
  /** 缺省用登录状态机里的客户端（测试与预览可注入）。 */
  client?: UnifoldClient | null;
  /** 缺省用登录状态机里的服务器地址，用于 MCP 配置。 */
  serverUrl?: string;
  /** 首屏二级标签（预览用），缺省「AI 钥匙」。 */
  initialTab?: GatewayTab;
  /** 「邮箱账号」页的添加入口：由导航器压栈到三步向导。 */
  onAddAccount?: () => void;
}

/** 控制台主标签容器：二级标签 + 各分区内容。 */
export function GatewayScreen({ client, serverUrl, initialTab = 'tokens', onAddAccount }: GatewayScreenProps) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const [tab, setTab] = useState<GatewayTab>(initialTab);
  return (
    <View testID="gateway-screen" style={[styles.screen, { backgroundColor: colors.background }]}>
      <View style={[styles.appBar, { backgroundColor: colors.surface, paddingTop: insets.top + space.sm,
        paddingLeft: insets.left + space.md, paddingRight: insets.right + space.md }]}>
        <Text accessibilityRole="header" style={[typeScale.headlineSmall, { color: colors.text }]}>{t('mobile.nav.gateway')}</Text>
        <Text style={[typeScale.bodySmall, { color: colors.textMuted }]}>{t('mobile.gateway.subtitle')}</Text>
      </View>
      <View accessibilityRole="tablist" style={[styles.tabBar, { borderBottomColor: colors.outline,
        backgroundColor: colors.surface, paddingLeft: insets.left, paddingRight: insets.right }]}>
        {TABS.map(({ id, labelKey }) => {
          const selected = tab === id;
          return (
            <Pressable key={id} testID={`gateway-tab-${id}`} accessibilityRole="tab" accessibilityState={{ selected }}
              onPress={() => setTab(id)} style={[styles.tab, { borderBottomColor: selected ? colors.accent : 'transparent' }]}>
              <Text style={[typeScale.labelLarge, { color: selected ? colors.accent : colors.textMuted }]}>{t(labelKey)}</Text>
            </Pressable>
          );
        })}
      </View>
      {tab === 'tokens' ? <AgentTokensView client={client} serverUrl={serverUrl} /> : tab === 'accounts' ? (
        <AccountsView client={client} onAddAccount={onAddAccount ?? (() => undefined)} />
      ) : (
        <View testID={`gateway-placeholder-${tab}`} style={styles.placeholder}>
          <ScrollText size={28} strokeWidth={1.5} color={colors.textFaint} />
          <Text style={[typeScale.bodyMedium, styles.placeholderText, { color: colors.textMuted }]}>{t('mobile.nav.placeholder')}</Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  appBar: { gap: space.xs, paddingBottom: space.sm },
  tabBar: { flexDirection: 'row', borderBottomWidth: 1 },
  tab: { minHeight: MIN_TOUCH_SIZE, minWidth: 88, alignItems: 'center', justifyContent: 'center', paddingHorizontal: space.md, borderBottomWidth: 2 },
  placeholder: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.sm, padding: space.xl, paddingBottom: space.xxl },
  placeholderText: { textAlign: 'center' },
});
