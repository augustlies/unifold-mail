/**
 * 归一（Unifold）安卓 Material 3 基础控件：按钮、卡片、徽章、输入框、筛选芯片。
 * 颜色只用 `useTheme()` 的语义角色，尺寸走 `tokens.ts`（48dp 触控、6px 圆角、4dp 网格），
 * 字号走 `typography.ts` 的 Material 3 字阶；卡片只用 1dp 描边、不加阴影（DESIGN.md）。
 */
import { useState, type ReactNode } from 'react';
import {
  ActivityIndicator,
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
import { MIN_TOUCH_SIZE, RADIUS, space, type ThemeColors } from '../../theme/tokens';
import { typeScale } from '../../theme/typography';

interface Paint { background: string; foreground: string; border: string; }

/** M3 开关的四色：关闭态轨道/拇指、打开态轨道/拇指。 */
export interface SwitchPaint {
  trackOff: string;
  trackOn: string;
  thumbOff: string;
  thumbOn: string;
}

/**
 * 开关配色（M3）：关闭态拇指不能用 `surface`——深色下与深色轨道几乎同色、看不出开关位置；
 * 统一改成「轨道 = 输入框描边 / 打开 = 品牌强调色，拇指 = 弱文字色 / onAccent」。
 */
export function switchPaint(c: ThemeColors): SwitchPaint {
  return { trackOff: c.inputBorder, trackOn: c.accent, thumbOff: c.textMuted, thumbOn: c.onAccent };
}
/* ── 按钮：filled / outlined / tonal / text / destructive，高 ≥48dp ── */
export type AppButtonVariant = 'filled' | 'outlined' | 'tonal' | 'text' | 'destructive';

function buttonPaint(variant: AppButtonVariant, c: ThemeColors): Paint {
  switch (variant) {
    case 'tonal':
      return { background: c.accentSoft, foreground: c.accent, border: 'transparent' };
    case 'outlined':
      return { background: 'transparent', foreground: c.text, border: c.inputBorder };
    case 'text':
      return { background: 'transparent', foreground: c.accent, border: 'transparent' };
    case 'destructive':
      return { background: c.destructive, foreground: c.onDestructive, border: 'transparent' };
    default:
      return { background: c.primary, foreground: c.onPrimary, border: 'transparent' };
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
  accessibilityLabel,
  testID,
}: AppButtonProps) {
  const { colors } = useTheme();
  const paint = buttonPaint(variant, colors);
  const inactive = disabled || loading;
  return (
    <Pressable
      testID={testID}
      onPress={inactive ? undefined : onPress}
      disabled={inactive}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: inactive, busy: loading }}
      style={({ pressed }) => [
        styles.button,
        fullWidth && styles.fullWidth,
        { backgroundColor: paint.background, borderColor: paint.border, opacity: inactive ? 0.45 : pressed ? 0.85 : 1 },
      ]}
    >
      {loading ? <ActivityIndicator size="small" color={paint.foreground} /> : icon}
      <Text numberOfLines={1} style={[typeScale.labelLarge, { color: paint.foreground }]}>
        {label}
      </Text>
    </Pressable>
  );
}

/* ── 卡片：1dp 描边，不加阴影，不套卡片 ── */
export interface AppCardProps {
  children: ReactNode;
  padded?: boolean;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
  testID?: string;
}

export function AppCard({ children, padded = true, style, accessibilityLabel, testID }: AppCardProps) {
  const { colors } = useTheme();
  return (
    <View
      testID={testID}
      accessibilityLabel={accessibilityLabel}
      style={[styles.card, padded && styles.cardPadded, { backgroundColor: colors.surface, borderColor: colors.outline }, style]}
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
      return { background: c.destructive, foreground: c.onDestructive, border: 'transparent' };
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

/* ── 输入框：Label 在上、外框 ≥48dp、错误文案在下 ── */
export interface AppInputProps extends Omit<TextInputProps, 'style'> {
  label: string;
  error?: string | null;
  hint?: string;
  containerStyle?: StyleProp<ViewStyle>;
}

export function AppInput({ label, error, hint, containerStyle, editable = true, ...rest }: AppInputProps) {
  const { colors } = useTheme();
  const [focused, setFocused] = useState(false);
  const borderColor = error ? colors.destructive : focused ? colors.accent : colors.inputBorder;
  return (
    <View style={[styles.field, containerStyle]}>
      <Text style={[typeScale.labelMedium, { color: colors.textMuted }]}>{label}</Text>
      <View style={[styles.inputFrame, { backgroundColor: colors.surface, borderColor, borderWidth: focused || error ? 2 : 1 }]}>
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

/* ── 筛选芯片：48dp 触控区，选中态走 accessibilityState.selected ── */
export interface FilterChipProps {
  label: string;
  selected?: boolean;
  onPress?: () => void;
  disabled?: boolean;
  testID?: string;
}

export function FilterChip({ label, selected = false, onPress, disabled = false, testID }: FilterChipProps) {
  const { colors } = useTheme();
  return (
    <Pressable
      testID={testID}
      onPress={disabled ? undefined : onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected, disabled }}
      style={({ pressed }) => [
        styles.chip,
        {
          backgroundColor: selected ? colors.accentSoft : colors.surface,
          borderColor: selected ? colors.accent : colors.outline,
          opacity: disabled ? 0.45 : pressed ? 0.85 : 1,
        },
      ]}
    >
      {selected ? <Svg width={16} height={16} viewBox="0 0 16 16" accessibilityElementsHidden><Path d="M3.2 8.4 6.4 11.6 12.8 4.8" fill="none" stroke={colors.accent} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" /></Svg> : null}
      <Text numberOfLines={1} style={[typeScale.labelLarge, { color: selected ? colors.accent : colors.textMuted }]}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: { minHeight: MIN_TOUCH_SIZE, minWidth: MIN_TOUCH_SIZE, paddingHorizontal: space.lg, paddingVertical: space.md, borderRadius: RADIUS, borderWidth: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.sm },
  fullWidth: { alignSelf: 'stretch' },
  card: { borderWidth: 1, borderRadius: RADIUS },
  cardPadded: { padding: space.lg, gap: space.sm },
  badge: { alignSelf: 'flex-start', borderRadius: RADIUS, paddingHorizontal: space.sm, paddingVertical: 2 },
  field: { gap: space.xs, alignSelf: 'stretch' },
  inputFrame: { minHeight: MIN_TOUCH_SIZE, borderRadius: RADIUS, paddingHorizontal: space.md, justifyContent: 'center' },
  inputText: { paddingVertical: space.md, textAlignVertical: 'center' },
  chip: { minHeight: MIN_TOUCH_SIZE, minWidth: MIN_TOUCH_SIZE, paddingHorizontal: space.md, borderRadius: RADIUS, borderWidth: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.xs },
});
