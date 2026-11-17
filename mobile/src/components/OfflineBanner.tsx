/**
 * 归一（Unifold）安卓离线提示条（M9-T14）。
 *
 * 断网时贴在导航壳顶部：琥珀提醒底 + 图标 + 一句「正在显示已缓存内容」，再补一句写操作
 * 需联网的原因；不做弹窗、不挡操作。提示条自己吃掉状态栏 inset，外壳把内容区的 top inset
 * 归零，避免出现双层留白。`accessibilityLiveRegion="polite"` 让读屏在状态变化时念一次；
 * 恢复联网时用 `LayoutAnimation` 平滑收起（系统「减少动画」开着时直接切换）。
 */
import { useEffect, useState } from 'react';
import { LayoutAnimation, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { WifiOff } from 'lucide-react-native';

import { t } from '../i18n/mobileI18n';
import { useOnlineStatus } from '../offline/useNetworkStatus';
import { useTheme } from '../theme/ThemeProvider';
import { space } from '../theme/tokens';
import { typeScale } from '../theme/typography';

const ICON_SIZE = 18;

/** 提示条可见性：离线后立刻出现，恢复联网时先播一帧收起动画再卸载。 */
export function useOfflineBannerVisible(): boolean {
  const online = useOnlineStatus();
  const { reduceMotion } = useTheme();
  const [visible, setVisible] = useState(!online);
  useEffect(() => {
    if (visible === !online) return;
    if (reduceMotion) {
      setVisible(!online);
      return;
    }
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setVisible(!online);
  }, [online, visible, reduceMotion]);
  return visible;
}

/** 纯展示：`visible` 由调用方决定，预览与测试可直接传值（不依赖 NetInfo）。 */
export function OfflineBannerView({ visible }: { visible: boolean }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  if (!visible) return null;
  return (
    <View
      testID="offline-banner"
      accessibilityLiveRegion="polite"
      style={[
        styles.banner,
        {
          backgroundColor: colors.warningSoft,
          borderBottomColor: colors.warning,
          paddingTop: insets.top + space.xs,
          paddingLeft: insets.left + space.md,
          paddingRight: insets.right + space.md,
        },
      ]}
    >
      <WifiOff size={ICON_SIZE} strokeWidth={1.75} color={colors.warning} />
      <View style={styles.copy}>
        <Text style={[typeScale.labelLarge, { color: colors.warning }]}>{t('mobile.offline.banner')}</Text>
        <Text style={[typeScale.labelMedium, { color: colors.warning }]}>{t('mobile.offline.writeHint')}</Text>
      </View>
    </View>
  );
}

/** 自取在线状态的提示条（挂在导航壳顶部）。 */
export function OfflineBanner() {
  const visible = useOfflineBannerVisible();
  return <OfflineBannerView visible={visible} />;
}

const styles = StyleSheet.create({
  banner: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingBottom: space.xs, borderBottomWidth: 1 },
  copy: { flex: 1, gap: 2 },
});
