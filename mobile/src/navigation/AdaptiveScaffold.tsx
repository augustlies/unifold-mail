import { M3NavBar } from '../components/m3/M3NavBar';
import { M3Badge } from '../components/m3/M3Badge';
/**
 * 归一（Unifold）安卓自适应导航外壳（Material 3）。
 *
 * 宽度 <600dp 用底部 Navigation Bar，≥600dp 换成左侧 Navigation Rail；两种形态共用
 * `MAIN_TAB_ITEMS`（顺序、图标、词典键）与同一个 `onSelectTab`。选中项用 `selected`
 * 胶囊底 + 加粗文字 + `accessibilityState.selected`（不只靠颜色区分），每个条目
 * ≥48dp 触控高度、图标 20dp。「待审批」挂 `usePendingApprovalCount` 角标：0 不显示、
 * >99 显示 `99+`、30 秒轮询兜底（后续卡接 SSE 后仍保留轮询，断线时计数不归零）。
 * 系统返回键：非收件箱主目的地先回收件箱，收件箱根页放行给系统（退出 / 预测性返回）。
 */
import { useEffect, useState, type ReactNode } from 'react';
import { BackHandler, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ClipboardCheck, Mail, User, type LucideIcon } from 'lucide-react-native';

import type { UnifoldClient } from '@unifold/shared';

import { useAuthStore } from '../auth/authStore';
import { BrandMark } from '../components/BrandMark';
import { KiroweenDecor } from '../components/KiroweenDecor';
import { t, type MobileTranslationKey } from '../i18n/mobileI18n';
import { useHeadingStyle, useTheme } from '../theme/ThemeProvider';
import { kiroweenDecor, MIN_TOUCH_SIZE, space } from '../theme/tokens';
import { typeScale } from '../theme/typography';
import type { MainTabId } from './types';

/** 侧轨断点：Material 3 的 compact 窗口上限是 599dp。 */
export const RAIL_MIN_WIDTH = 600;
/** 待审批角标轮询间隔（SSE 未接通时的兜底）。 */
export const PENDING_POLL_MS = 30_000;
/** 一次最多数这么多条待审批，够判断「超过 99」即可。 */
const PENDING_FETCH_LIMIT = 100;
const ICON_SIZE = 20;
const PILL_WIDTH = 48;
const PILL_HEIGHT = 28;

/** 一个主目的地：图标 + 词典键，底栏与侧轨共用。 */
export interface MainTabItem {
  id: MainTabId;
  icon: LucideIcon;
  labelKey: MobileTranslationKey;
}

/** 三个主目的地（顺序与 `MAIN_TAB_IDS` 一致）。 */
export const MAIN_TAB_ITEMS = [
  { id: 'inbox', icon: Mail, labelKey: 'mobile.nav.mail' },
  { id: 'approvals', icon: ClipboardCheck, labelKey: 'nav.approvals' },
  { id: 'settings', icon: User, labelKey: 'mobile.nav.me' },
] as const satisfies readonly MainTabItem[];

/** 当前窗口是否够宽到用侧轨（≥600dp）。 */
export function useWideLayout(): boolean {
  const { width } = useWindowDimensions();
  return width >= RAIL_MIN_WIDTH;
}

/** 角标文案：0（或非法）不显示，超过 99 一律 `99+`。 */
export function formatPendingBadge(count: number): string | null {
  if (!Number.isFinite(count) || count <= 0) return null;
  return count > 99 ? '99+' : String(Math.floor(count));
}

/**
 * 待审批数量：挂载即拉一次，之后每 30 秒轮询；`client` 为 null 时计数归零。
 * 失败（断网、令牌过期）保留上一次计数，不弹错、不打日志。
 */
export function usePendingApprovalCount(clientOverride?: UnifoldClient | null): number {
  const storeClient = useAuthStore((state) => state.client);
  const client = clientOverride === undefined ? storeClient : clientOverride;
  const [count, setCount] = useState(0);

  useEffect(() => {
    if (!client) {
      setCount(0);
      return;
    }
    let alive = true;
    const refresh = async () => {
      try {
        const page = await client.listApprovals({ status: 'pending', limit: PENDING_FETCH_LIMIT });
        if (alive) setCount(page.approvals.length);
      } catch {
        // 断网或令牌过期：保留上一次计数，下一轮再试。
      }
    };
    void refresh();
    const timer = setInterval(() => void refresh(), PENDING_POLL_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [client]);

  return count;
}

/** 单个目的地：胶囊图标 + 文字；选中态同时改底色、字重与读数状态。 */
function TabButton({ item, selected, badgeCount, layout, onPress }: {
  item: MainTabItem;
  selected: boolean;
  badgeCount: number;
  layout: 'bar' | 'rail';
  onPress: () => void;
}) {
  const { colors, skin = 'porcelain', scheme = 'light' } = useTheme();
  // Kiroween 皮肤下选中项用南瓜橙描边 + 半透明光晕（白瓷零装饰节点：pumpkin 为 null）。
  const pumpkin = skin === 'kiroween' ? kiroweenDecor[scheme].pumpkin : null;
  const glowing = pumpkin !== null && selected;
  const Icon = item.icon;
  const label = t(item.labelKey);
  const badge = formatPendingBadge(badgeCount);
  // 读屏时把角标数量念出来（中英词典各自成句，用逗号连起来两种语言都通顺）。
  const accessibilityLabel = badge ? `${label}, ${t('nav.pendingCount', { count: badgeCount })}` : label;
  return (
    <Pressable
      testID={`nav-tab-${item.id}`}
      onPress={onPress}
      accessibilityRole="tab"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ selected }}
      style={[styles.tab, layout === 'rail' ? styles.tabRail : styles.tabBar]}
    >
      <View style={[styles.iconPill, { backgroundColor: selected ? colors.selected : 'transparent', borderWidth: glowing ? 1.5 : 0, borderColor: pumpkin ?? 'transparent' }]}>
        {glowing ? (
          <>
            <View testID={`nav-glow-${item.id}`} pointerEvents="none" accessible={false} importantForAccessibility="no-hide-descendants" style={[styles.pillHalo, { borderColor: pumpkin }]} />
            <View pointerEvents="none" accessible={false} importantForAccessibility="no-hide-descendants" style={[styles.pillWash, { backgroundColor: pumpkin }]} />
          </>
        ) : null}
        <Icon size={ICON_SIZE} strokeWidth={selected ? 2 : 1.75} color={selected ? colors.accent : colors.textMuted} />
        {badge ? (
          <View testID={`nav-badge-${item.id}`} style={[styles.badge, { backgroundColor: colors.accent, borderColor: colors.sidebar }]}>
            <Text numberOfLines={1} style={[typeScale.labelSmall, styles.badgeText, { color: colors.onAccent }]}>
              {badge}
            </Text>
          </View>
        ) : null}
      </View>
      <Text numberOfLines={1} style={[typeScale.labelMedium, { color: selected ? colors.text : colors.textMuted, fontWeight: selected ? '700' : '500' }]}>
        {label}
      </Text>
    </Pressable>
  );
}

/** 导航条：紧凑窗口是底部 3 项 Navigation Bar（62dp + 手势区 inset），宽窗口是左侧 Rail。 */
function NavigationStrip({ wide, activeTab, onSelectTab, badgeCount }: {
  wide: boolean;
  activeTab: MainTabId;
  onSelectTab: (tab: MainTabId) => void;
  badgeCount: number;
}) {
  const { colors } = useTheme();
  const headingStyle = useHeadingStyle();
  const insets = useSafeAreaInsets();
  const items = MAIN_TAB_ITEMS.map((item) => (
    <TabButton
      key={item.id}
      item={item}
      layout={wide ? 'rail' : 'bar'}
      selected={item.id === activeTab}
      badgeCount={item.id === 'approvals' ? badgeCount : 0}
      onPress={() => onSelectTab(item.id)}
    />
  ));
  if (wide) {
    return (
      <View testID="nav-rail" accessibilityRole="tablist" style={[styles.rail, { backgroundColor: colors.sidebar, borderRightColor: colors.outline, paddingTop: insets.top + space.md, paddingBottom: insets.bottom + space.md }]}>
        <View style={styles.railBrand}>
          <BrandMark size={24} />
          <Text accessibilityRole="header" style={[headingStyle(typeScale.titleSmall, t('app.brand')), { color: colors.text }]}>{t('app.brand')}</Text>
        </View>
        {/* 横屏手机只有 360dp 高：目的地多了或系统字体放大时侧轨内部滚动，不裁切。 */}
        <ScrollView style={styles.railScroll} contentContainerStyle={styles.railItems} showsVerticalScrollIndicator={false}>
          {items}
        </ScrollView>
      </View>
    );
  }
  return (
    <View testID="nav-bar"><M3NavBar activeRoute={activeTab} onNavigate={onSelectTab}
      destinations={MAIN_TAB_ITEMS.map(({ id, labelKey, icon: Icon }) => ({
        route: id, label: t(labelKey), icon: color => <Icon size={24} color={color} />,
        accessibilityLabel: id === 'approvals' && badgeCount > 0 ? `${t(labelKey)}, ${t('nav.pendingCount', { count: badgeCount })}` : t(labelKey),
        badge: id === 'approvals' && badgeCount > 0 ? <View testID="nav-badge-approvals"><M3Badge count={badgeCount} /></View> : null,
      }))} /></View>
  );
}

export interface AdaptiveScaffoldProps {
  activeTab: MainTabId;
  onSelectTab: (tab: MainTabId) => void;
  /** 角标数量；不传则用 30 秒轮询结果（测试与预览可写死）。 */
  pendingCount?: number;
  /** 轮询用的客户端；不传则取登录状态机里的那一个。 */
  client?: UnifoldClient | null;
  children: ReactNode;
}

/** 自适应外壳：底栏 / 侧轨 + 内容区 + 返回键协同。 */
export function AdaptiveScaffold({ activeTab, onSelectTab, pendingCount, client, children }: AdaptiveScaffoldProps) {
  useTranslation();
  const { colors } = useTheme();
  const wide = useWideLayout();
  const polled = usePendingApprovalCount(client);
  const badgeCount = Math.max(0, pendingCount ?? polled);

  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (activeTab === 'inbox') return false;
      onSelectTab('inbox');
      return true;
    });
    return () => subscription.remove();
  }, [activeTab, onSelectTab]);

  return (
    <View style={[styles.root, wide ? styles.rootWide : styles.rootCompact, { backgroundColor: colors.background }]}>
      <KiroweenDecor variant="scaffold" />
      {wide ? <NavigationStrip wide activeTab={activeTab} onSelectTab={onSelectTab} badgeCount={badgeCount} /> : null}
      <View style={styles.content}>{children}</View>
      {wide ? null : <NavigationStrip wide={false} activeTab={activeTab} onSelectTab={onSelectTab} badgeCount={badgeCount} />}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  rootCompact: { flexDirection: 'column' },
  rootWide: { flexDirection: 'row' },
  content: { flex: 1 },
  bar: { flexDirection: 'row', alignItems: 'flex-start', borderTopWidth: 1, minHeight: 62, paddingTop: space.sm },
  tab: { alignItems: 'center', gap: space.xs, paddingVertical: space.xs },
  tabBar: { flex: 1, minHeight: MIN_TOUCH_SIZE },
  tabRail: { minHeight: MIN_TOUCH_SIZE, paddingVertical: space.sm, marginBottom: space.sm },
  iconPill: { width: PILL_WIDTH, height: PILL_HEIGHT, borderRadius: PILL_HEIGHT / 2, alignItems: 'center', justifyContent: 'center' },
  pillHalo: { position: 'absolute', top: -space.xs, bottom: -space.xs, left: -space.xs, right: -space.xs, borderRadius: PILL_HEIGHT / 2 + space.xs, borderWidth: 2, opacity: 0.34 },
  pillWash: { position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, borderRadius: PILL_HEIGHT / 2, opacity: 0.16 },
  badge: { position: 'absolute', top: -4, right: 0, minWidth: 18, height: 18, borderRadius: 9, borderWidth: 2, paddingHorizontal: 3, alignItems: 'center', justifyContent: 'center' },
  badgeText: { fontSize: 10, lineHeight: 12, fontWeight: '700' },
  rail: { width: 80, borderRightWidth: 1 },
  railBrand: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.xs, marginBottom: space.md },
  railScroll: { flex: 1 },
  railItems: { alignItems: 'center', paddingBottom: space.xs },
});
