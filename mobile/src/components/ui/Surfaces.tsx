/**
 * 归一（Unifold）安卓浮层容器（M9-FIX3）。
 *
 * 安卓没有真模糊：底部面板与 Dialog 的内容区一律用不透明的 `popover` 实底，磨砂感只靠
 * 顶部釉面高光外缘（`glassBorder`）+ `float` 投影 + 暗色遮罩（`scrim`）表达，这样面板底下
 * 的信件标题不会透上来。半透明的 `glassBg` 只留给底部导航栏。
 *
 * 三个组件就是全 App 的浮层骨架：`SheetScrim`（遮罩，点一下收起）、`SheetSurface`（底部
 * 面板内容区，底部让出系统手势区）、`DialogSurface`（居中弹窗内容区）。
 */
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useTheme } from '../../theme/ThemeProvider';
import { radius, space } from '../../theme/tokens';

export interface SheetScrimProps {
  /** 点遮罩收起浮层（与系统返回键同一个动作）。 */
  onPress: () => void;
  /** 读屏念的关闭标签。 */
  accessibilityLabel: string;
  testID?: string;
}

/** 浮层背后的遮罩。 */
export function SheetScrim({ onPress, accessibilityLabel, testID }: SheetScrimProps) {
  const { colors } = useTheme();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      style={[StyleSheet.absoluteFill, { backgroundColor: colors.scrim }]}
    />
  );
}

export interface SheetSurfaceProps {
  children: ReactNode;
  testID?: string;
  /** 面板最高占屏比，缺省 88%。 */
  maxHeight?: ViewStyle['maxHeight'];
  /** 只放各面板自己的布局（内边距等），底色与投影由本组件统一给。 */
  style?: StyleProp<ViewStyle>;
}

/** 底部面板内容区：不透明表面 + 细描边，底部让出系统手势区。 */
export function SheetSurface({ children, testID, maxHeight = '88%', style }: SheetSurfaceProps) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <View
      testID={testID}
      style={[
        styles.sheet,
        {
          maxHeight,
          backgroundColor: colors.popover,
          borderColor: colors.outline,
          paddingBottom: insets.bottom + space.md,
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}

export interface DialogSurfaceProps {
  children: ReactNode;
  testID?: string;
  /** 只放各弹窗自己的宽高与内边距，底色与投影由本组件统一给。 */
  style?: StyleProp<ViewStyle>;
}

/** 居中弹窗内容区：不透明表面与细描边。 */
export function DialogSurface({ children, testID, style }: DialogSurfaceProps) {
  const { colors } = useTheme();
  return (
    <View
      testID={testID}
      accessibilityViewIsModal
      style={[
        styles.dialog,
        { backgroundColor: colors.popover, borderColor: colors.outline },
        style,
      ]}
    >
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  sheet: { borderTopLeftRadius: radius.slab, borderTopRightRadius: radius.slab, borderTopWidth: 1, paddingTop: space.sm },
  dialog: { borderRadius: radius.card, borderWidth: 1 },
});
