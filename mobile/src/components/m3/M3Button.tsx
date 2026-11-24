import type { ReactNode } from 'react';
import { Pressable, Text, View, StyleSheet } from 'react-native';
import { useTheme } from '../../theme/ThemeProvider';
import { m3Shape, m3Spacing as s, m3Typography, m3StateLayer } from '../../theme/m3Tokens';

export interface M3ButtonProps {
  label: string;
  variant?: 'filled' | 'tonal' | 'outlined' | 'text';
  disabled?: boolean;
  onPress?: () => void;
  leadingIcon?: (color: string) => ReactNode;
  accessibilityLabel?: string;
}

/** 全圆 M3 文案按钮；40dp 视觉高度，48dp 最小触域。 */
export function M3Button({ label, variant = 'filled', disabled = false, onPress,
  leadingIcon, accessibilityLabel }: M3ButtonProps) {
  const { m3Colors: c } = useTheme();
  const filled = variant === 'filled' || variant === 'tonal';
  const fg = disabled ? c.onSurface + '61' : variant === 'filled' ? c.onPrimary
    : variant === 'tonal' ? c.onSecondaryContainer : c.primary;
  const bg = disabled && filled ? c.onSurface + '1F' : disabled ? undefined
    : variant === 'filled' ? c.primary : variant === 'tonal' ? c.secondaryContainer : undefined;
  return <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? label}
    accessibilityState={{ disabled }} disabled={disabled} onPress={onPress}
    style={{ minHeight: s.xl, justifyContent: 'center' }}>
    {({ pressed }) => <View style={{ minHeight: 40, borderRadius: m3Shape.cornerFull,
      overflow: 'hidden', backgroundColor: bg, borderWidth: variant === 'outlined' ? 1 : 0,
      borderColor: disabled ? c.onSurface + '1F' : c.outline, paddingHorizontal: s.md,
      paddingVertical: s.xs2, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: s.xs2 }}>
      {pressed && !disabled && <View pointerEvents="none" style={[StyleSheet.absoluteFill,
        { backgroundColor: fg, opacity: m3StateLayer.pressed }]} />}
      {leadingIcon && <View accessible={false} importantForAccessibility="no-hide-descendants">{leadingIcon(fg)}</View>}
      <Text style={[m3Typography.labelLg, { color: fg, flexShrink: 1 }]}>{label}</Text>
    </View>}
  </Pressable>;
}
