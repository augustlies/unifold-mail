/**
 * 归一（Unifold）安卓全局 Material 3 Snackbar。
 *
 * 瞬态反馈只走 Snackbar（打断式决定才用 Dialog）。队列是模块级单例，任何屏幕调
 * `showSnackbar()` 入队，`SnackbarHost` 在聚焦的原生屏内渲染队首那条：4 秒自动收起，可带一枚
 * 「撤销」按钮。位置在底栏上方（宽窗口用侧轨时贴底）并叠加手势区 inset。颜色取反色面
 * （`primary` / `onPrimary`）、动作文字用 `accentSoft`，两套主题都在 4.5:1 以上。
 */
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { Animated, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { RAIL_MIN_WIDTH } from '../navigation/AdaptiveScaffold';
import { useTheme } from '../theme/ThemeProvider';
import { MIN_TOUCH_SIZE, RADIUS, space } from '../theme/tokens';
import { typeScale } from '../theme/typography';

/** 一条 Snackbar 的内容与可选动作（`actionLabel` 缺省不显示按钮，`durationMs` 缺省 4 秒）。 */
export interface SnackbarOptions {
  message: string;
  actionLabel?: string;
  onAction?: () => void;
  durationMs?: number;
}

interface SnackbarItem extends SnackbarOptions {
  id: number;
}

/** 缺省停留时间（Material 3 建议 4–10 秒）；底栏高度与 `AdaptiveScaffold` 的 minHeight 80 一致。 */
export const SNACKBAR_DURATION_MS = 4000;
const BOTTOM_BAR_HEIGHT = 80;

let queue: SnackbarItem[] = [];
let nextId = 1;
let timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

function readCurrent(): SnackbarItem | null {
  return queue[0] ?? null;
}

function startTimer(): void {
  clearTimeout(timer);
  const item = readCurrent();
  timer = item ? setTimeout(dismissSnackbar, item.durationMs ?? SNACKBAR_DURATION_MS) : undefined;
}

/** 入队一条 Snackbar（同一时刻只显示队首，其余排队）。 */
export function showSnackbar(options: SnackbarOptions): void {
  queue = [...queue, { ...options, id: nextId }];
  nextId += 1;
  if (queue.length === 1) startTimer();
  emit();
}

/** 收起当前这条，显示下一条。 */
export function dismissSnackbar(): void {
  if (queue.length === 0) return;
  queue = queue.slice(1);
  startTimer();
  emit();
}

/** 清空队列（登出或测试收尾用）。 */
export function clearSnackbars(): void {
  queue = [];
  startTimer();
  emit();
}

/** 全局队列的当前反馈；计时由队列负责，跳转页面不会重置。 */
export function SnackbarHost({ aboveTabBar = true }: { aboveTabBar?: boolean }) {
  const { m3Colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const item = useSyncExternalStore(subscribe, readCurrent, readCurrent);
  const progress = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!item) return;
    progress.setValue(0);
    const animation = Animated.timing(progress, { toValue: 1, duration: 150, useNativeDriver: true });
    animation.start();
    return () => animation.stop();
  }, [item, progress]);

  if (!item) return null;
  const bottom = insets.bottom + (aboveTabBar && width < RAIL_MIN_WIDTH ? BOTTOM_BAR_HEIGHT + space.sm : space.lg);
  return (
    <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
      <Animated.View
        testID="snackbar"
        accessibilityRole="alert"
        accessibilityLiveRegion="polite"
        style={[styles.bar, { bottom, backgroundColor: m3Colors.inverseSurface, opacity: progress, transform: [{ translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [12, 0] }) }] }]}
      >
        <Text style={[typeScale.bodyMedium, styles.message, { color: m3Colors.inverseOnSurface }]}>{item.message}</Text>
        {item.actionLabel ? (
          <Pressable testID="snackbar-action" accessibilityRole="button" accessibilityLabel={item.actionLabel} onPress={() => { if (readCurrent()?.id !== item.id) return; dismissSnackbar(); item.onAction?.(); }} style={({ pressed }) => [styles.action, { opacity: pressed ? 0.7 : 1 }]}>
            <Text style={[typeScale.labelLarge, { color: m3Colors.inversePrimary }]}>{item.actionLabel}</Text>
          </Pressable>
        ) : null}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { position: 'absolute', left: space.lg, right: space.lg, minHeight: MIN_TOUCH_SIZE, borderRadius: RADIUS, paddingLeft: space.lg, paddingRight: space.sm, paddingVertical: space.sm, flexDirection: 'row', alignItems: 'center', gap: space.sm },
  message: { flex: 1 },
  action: { minHeight: MIN_TOUCH_SIZE, minWidth: MIN_TOUCH_SIZE, paddingHorizontal: space.md, alignItems: 'center', justifyContent: 'center', borderRadius: RADIUS },
});
