import type { ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useTheme } from '../../theme/ThemeProvider';
import { m3Shape, m3Spacing } from '../../theme/m3Tokens';

export interface M3IconButtonProps {
  testID?: string;
  label?: string;
  accessibilityLabel: string;
  icon: (color: string) => ReactNode;
  variant?: 'standard' | 'filled' | 'toggle-selected';
  disabled?: boolean;
  onPress?: () => void;
}

/** 原生水纹图标按钮；外层实体触域 48dp。 */
export function M3IconButton({ testID, label, accessibilityLabel, icon, variant = 'standard',
  disabled = false, onPress }: M3IconButtonProps) {
  const { m3Colors: c } = useTheme();
  const selected = variant === 'toggle-selected';
  const fg = disabled ? c.onSurface + '61' : selected ? c.onPrimary : c.onSurfaceVariant;
  const bg = disabled && variant !== 'standard' ? c.onSurface + '1F'
    : selected ? c.primary : variant === 'filled' ? c.surfaceContainerHighest : undefined;
  return <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={accessibilityLabel}
    accessibilityState={{ disabled, ...(selected ? { selected: true } : {}) }}
    disabled={disabled} onPress={onPress}
    android_ripple={{ color: fg + (disabled ? '' : '1F'), borderless: false, foreground: true }}
    style={{ width: m3Spacing.xl, height: label ? undefined : m3Spacing.xl, minHeight: m3Spacing.xl, minWidth: m3Spacing.xl, borderRadius: m3Shape.cornerFull,
      overflow: 'hidden', alignItems: 'center', justifyContent: 'center' }}>
    <View pointerEvents="none" style={{ width: 40, height: 40, borderRadius: m3Shape.cornerFull,
      backgroundColor: bg, alignItems: 'center', justifyContent: 'center' }}
      accessible={false} importantForAccessibility="no-hide-descendants">{icon(fg)}</View>{label && <Text style={{ fontSize: 12, color: fg }}>{label}</Text>}
  </Pressable>;
}
