/**
 * 归一（Unifold）安卓 Material 3 基础控件：按钮、卡片、徽章、输入框、筛选芯片。
 *
 * 外观遵循白瓷 / 墨釉（见 `theme/tokens.ts` 头注释）：颜色只取 `useTheme()` 的语义角色，
 * 圆角取 `radius`、阴影取 `shadows`，尺寸走 48dp 触控与 4dp 网格，字号走 M3 字阶。
 * 主按钮纪律：`filled`（钴蓝）只给每个区域唯一的高权重动作（批准 / 发送 / 登录 / 保存），
 * 其余动作一律 `outlined`（白瓷次级按钮）；按下 110ms 缩到 0.985，系统「减少动画」时不缩放。
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  ActivityIndicator,
  Animated,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  type StyleProp,
  type TextInputProps,
  type ViewStyle,
} from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { useTheme } from '../../theme/ThemeProvider';
import {
  MIN_TOUCH_SIZE, PRESS_FEEDBACK_MS, PRESS_SCALE, radius, shadows as shadowTokens, space,
  type ShadowKind, type ThemeColors,
} from '../../theme/tokens';
import { typeScale } from '../../theme/typography';

interface Paint { background: string; foreground: string; border: string; shadow?: ShadowKind; }

/** M3 开关的四色：关闭态轨道/拇指、打开态轨道/拇指。 */
export interface SwitchPaint {
  trackOff: string;
  trackOn: string;
  thumbOff: string;
  thumbOn: string;
}

/**
 * 开关配色（M3）：关闭态拇指不能用 `surface`——深色下与深色轨道几乎同色、看不出开关位置；
 * 统一改成「轨道 = 输入框瓷边 / 打开 = 青花蓝，拇指 = 弱文字色 / onAccent」。
 */
export function switchPaint(c: ThemeColors): SwitchPaint {
  return { trackOff: c.inputBorder, trackOn: c.accent, thumbOff: c.textMuted, thumbOn: c.onAccent };
}

/** 按下反馈：110ms 缩到 0.985；系统开了「减少动画」就完全不缩放。 */
function usePressFeedback() {
  const { reduceMotion } = useTheme();
  const scale = useRef(new Animated.Value(1)).current;
  // 卸载时停掉还在跑的帧动画，避免测试与热重载留下悬挂的 requestAnimationFrame。
  useEffect(() => () => scale.stopAnimation(), [scale]);
  const animate = useCallback(
    (to: number) => {
      if (reduceMotion) return;
      Animated.timing(scale, { toValue: to, duration: PRESS_FEEDBACK_MS, useNativeDriver: true }).start();
    },
    [reduceMotion, scale],
  );
  return {
    scaleStyle: { transform: [{ scale }] } as ViewStyle,
    onPressIn: () => animate(PRESS_SCALE),
    onPressOut: () => animate(1),
  };
}

/* ── 按钮：filled / outlined / tonal / text / destructive，高 ≥48dp ── */
export type AppButtonVariant = 'filled' | 'outlined' | 'tonal' | 'text' | 'destructive';

function buttonPaint(variant: AppButtonVariant, c: ThemeColors, scheme: 'light' | 'dark'): Paint {
  switch (variant) {
    case 'tonal':
      return { background: c.accentSoft, foreground: c.accent, border: 'transparent' };
    case 'outlined':
      // 白瓷次级按钮：浅瓷底 + 瓷边 + 顶部内高光。
      return { background: c.secondaryButton, foreground: c.text, border: c.inputBorder, shadow: 'porcelainBtn' };
    case 'text':
      return { background: 'transparent', foreground: c.accent, border: 'transparent' };
    case 'destructive':
      // 墨釉的钧红是浅釉红，实底反白字只有 2.39:1：深色改用软底 + 钧红字。
      return scheme === 'dark'
        ? { background: c.destructiveSoft, foreground: c.destructive, border: 'transparent' }
        : { background: c.destructive, foreground: c.onDestructive, border: 'transparent' };
    default:
      return { background: c.primary, foreground: c.onPrimary, border: 'transparent', shadow: 'cobalt' };
  }
}

export interface AppButtonProps {
  label: string;
  onPress?: () => void;
  variant?: AppButtonVariant;
  loading?: boolean;
  disabled?: boolean;
  icon?: ReactNode;
  fullWidth?: boolean;
  /** 胶囊按钮（审批「批准 / 驳回」用 `radius.pill`）。 */
  pill?: boolean;
  accessibilityLabel?: string;
  testID?: string;
}

export function AppButton({
  label,
  onPress,
  variant = 'filled',
  loading = false,
  disabled = false,
  icon,
  fullWidth = false,
  pill = false,
  accessibilityLabel,
  testID,
}: AppButtonProps) {
  const { colors, scheme } = useTheme();
  const shadows = shadowTokens[scheme];
  const feedback = usePressFeedback();
  const paint = buttonPaint(variant, colors, scheme);
  const inactive = disabled || loading;
  // 钴蓝主按钮的禁用态有专门的低饱和瓷色；其余变体沿用整体降透明度。
  const dimmed = inactive && variant !== 'filled';
  return (
    <Animated.View style={[fullWidth && styles.fullWidth, feedback.scaleStyle]}>
      <Pressable
        testID={testID}
        onPress={inactive ? undefined : onPress}
        onPressIn={feedback.onPressIn}
        onPressOut={feedback.onPressOut}
        disabled={inactive}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel ?? label}
        accessibilityState={{ disabled: inactive, busy: loading }}
        style={({ pressed }) => [
          styles.button,
          pill && styles.pillButton,
          {
            backgroundColor: inactive && variant === 'filled' ? colors.primaryDisabled : pressed && variant === 'filled' ? colors.primaryPressed : paint.background,
            borderColor: paint.border,
            boxShadow: inactive ? undefined : paint.shadow ? shadows[paint.shadow] : undefined,
            opacity: dimmed ? 0.45 : 1,
          },
        ]}
      >
        {loading ? <ActivityIndicator size="small" color={paint.foreground} /> : icon}
        <Text
          numberOfLines={1}
          style={[typeScale.labelLarge, { color: inactive && variant === 'filled' ? colors.onPrimaryDisabled : paint.foreground }]}
        >
          {label}
        </Text>
      </Pressable>
    </Animated.View>
  );
}

/* ── 卡片：带釉厚边白瓷砖；`raised` 是凸起瓷砖（选中信件行、待批准卡、登录卡） ── */
export interface AppCardProps {
  children: ReactNode;
  padded?: boolean;
  raised?: boolean;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
  testID?: string;
}

export function AppCard({ children, padded = true, raised = false, style, accessibilityLabel, testID }: AppCardProps) {
  const { colors, scheme } = useTheme();
  const shadows = shadowTokens[scheme];
  return (
    <View
      testID={testID}
      accessibilityLabel={accessibilityLabel}
      style={[
        styles.card,
        padded && styles.cardPadded,
        {
          backgroundColor: raised ? colors.raised : colors.surface,
          boxShadow: raised ? shadows.raised : shadows.tile,
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}

/* ── 徽章：default / success / warning / destructive ── */
export type AppBadgeVariant = 'default' | 'success' | 'warning' | 'destructive';

function badgePaint(variant: AppBadgeVariant, c: ThemeColors): Paint {
  switch (variant) {
    case 'success':
      return { background: c.successSoft, foreground: c.success, border: 'transparent' };
    case 'warning':
      return { background: c.warningSoft, foreground: c.warning, border: 'transparent' };
    case 'destructive':
      // 软底 + 钧红字：两套主题都 ≥4.5:1，实底反白字在墨釉下只有 2.39:1。
      return { background: c.destructiveSoft, foreground: c.destructive, border: 'transparent' };
    default:
      return { background: c.surfaceVariant, foreground: c.textMuted, border: 'transparent' };
  }
}

export interface AppBadgeProps {
  label: string;
  variant?: AppBadgeVariant;
  testID?: string;
}

export function AppBadge({ label, variant = 'default', testID }: AppBadgeProps) {
  const { colors } = useTheme();
  const paint = badgePaint(variant, colors);
  return (
    <View testID={testID} style={[styles.badge, { backgroundColor: paint.background }]}>
      <Text numberOfLines={1} style={[typeScale.labelSmall, { color: paint.foreground }]}>
        {label}
      </Text>
    </View>
  );
}

/* ── 输入框：Label 在上、内凹瓷槽 ≥48dp、聚焦青花蓝焦点环、错误文案在下 ── */
export interface AppInputProps extends Omit<TextInputProps, 'style'> {
  label: string;
  error?: string | null;
  hint?: string;
  containerStyle?: StyleProp<ViewStyle>;
}

export function AppInput({ label, error, hint, containerStyle, editable = true, ...rest }: AppInputProps) {
  const { colors } = useTheme();
  const [focused, setFocused] = useState(false);
  const borderColor = error ? colors.destructive : focused ? colors.ring : colors.inputBorder;
  return (
    <View style={[styles.field, containerStyle]}>
      <Text style={[typeScale.labelMedium, { color: colors.textMuted }]}>{label}</Text>
      <View style={[styles.inputFrame, { backgroundColor: colors.surfaceVariant, borderColor, borderWidth: focused || error ? 2 : 1 }]}>
        <TextInput
          {...rest}
          editable={editable}
          onFocus={(event) => {
            setFocused(true);
            rest.onFocus?.(event);
          }}
          onBlur={(event) => {
            setFocused(false);
            rest.onBlur?.(event);
          }}
          placeholderTextColor={colors.textFaint}
          accessibilityLabel={rest.accessibilityLabel ?? label}
          accessibilityHint={error ?? hint}
          accessibilityState={{ disabled: !editable }}
          style={[typeScale.bodyLarge, styles.inputText, { color: colors.text }]}
        />
      </View>
      {error ? (
        <Text accessibilityLiveRegion="polite" style={[typeScale.bodySmall, { color: colors.destructive }]}>
          {error}
        </Text>
      ) : hint ? (
        <Text style={[typeScale.bodySmall, { color: colors.textFaint }]}>{hint}</Text>
      ) : null}
    </View>
  );
}

/* ── 筛选芯片：48dp 触控区，未选是内凹槽、选中是凸起小瓷片 ── */
export interface FilterChipProps {
  label: string;
  selected?: boolean;
  onPress?: () => void;
  disabled?: boolean;
  testID?: string;
  compact?: boolean;
}

export function FilterChip({ label, selected = false, onPress, disabled = false, testID, compact = false }: FilterChipProps) {
  const { colors, scheme } = useTheme();
  const shadows = shadowTokens[scheme];
  return (
    <Pressable
      testID={testID}
      onPress={disabled ? undefined : onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected, disabled }}
      hitSlop={compact ? { top: 6, bottom: 6 } : undefined}
      style={({ pressed }) => [
        styles.chip,
        compact && styles.compactChip,
        {
          backgroundColor: selected ? colors.raised : 'transparent',
          borderColor: selected ? colors.rim : colors.outline,
          boxShadow: selected ? shadows.porcelainBtn : undefined,
          opacity: disabled ? 0.45 : pressed ? 0.85 : 1,
        },
      ]}
    >
      {selected ? <Svg width={16} height={16} viewBox="0 0 16 16" accessibilityElementsHidden><Path d="M3.2 8.4 6.4 11.6 12.8 4.8" fill="none" stroke={colors.accent} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" /></Svg> : null}
      <Text numberOfLines={1} style={[typeScale.labelLarge, { color: selected ? colors.text : colors.textMuted, fontWeight: selected ? '600' : '400' }]}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: { minHeight: MIN_TOUCH_SIZE, minWidth: MIN_TOUCH_SIZE, paddingHorizontal: space.lg, paddingVertical: space.md, borderRadius: radius.control, borderWidth: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.sm },
  fullWidth: { alignSelf: 'stretch' },
  pillButton: { borderRadius: radius.pill, paddingHorizontal: space.xl },
  card: { borderRadius: radius.card },
  cardPadded: { padding: space.lg, gap: space.sm },
  badge: { alignSelf: 'flex-start', borderRadius: radius.sm, paddingHorizontal: space.sm, paddingVertical: 2 },
  field: { gap: space.xs, alignSelf: 'stretch' },
  inputFrame: { minHeight: MIN_TOUCH_SIZE, borderRadius: radius.control, paddingHorizontal: space.md, justifyContent: 'center' },
  inputText: { paddingVertical: space.md, textAlignVertical: 'center' },
  compactChip: { minHeight: 36 },
  chip: { minHeight: MIN_TOUCH_SIZE, minWidth: MIN_TOUCH_SIZE, paddingHorizontal: space.md, borderRadius: radius.pill, borderWidth: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.xs },
});
