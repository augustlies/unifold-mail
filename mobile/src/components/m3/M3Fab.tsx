import type { ReactNode } from 'react';
import { Pressable, Text, View, StyleSheet } from 'react-native';
import { useTheme } from '../../theme/ThemeProvider';
import { m3Shape, m3Spacing as s, m3Typography, m3Elevation, m3StateLayer } from '../../theme/m3Tokens';

export interface M3FabProps {
  accessibilityLabel: string;
  icon: (color: string) => ReactNode;
  label?: string;
  small?: boolean;
  disabled?: boolean;
  onPress?: () => void;
}

/** 标准、小号与扩展 FAB；按压提升到 level-4。 */
export function M3Fab({ accessibilityLabel, icon, label, small = false,
  disabled = false, onPress }: M3FabProps) {
  const { m3Colors: c } = useTheme();
  const size = small ? 40 : 56;
  const fg = disabled ? c.onSurface + '61' : c.onPrimaryContainer;
  return <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel}
    accessibilityState={{ disabled }} disabled={disabled} onPress={onPress}
    style={{ minHeight: s.xl, minWidth: s.xl, justifyContent: 'center', alignItems: 'center' }}>
    {({ pressed }) => <View style={{ minHeight: size, minWidth: size,
      borderRadius: m3Shape.cornerLg, overflow: 'hidden',
      backgroundColor: disabled ? c.onSurface + '1F' : c.primaryContainer,
      elevation: disabled ? m3Elevation.level0 : pressed ? m3Elevation.level4 : m3Elevation.level3,
      shadowColor: c.scrim, paddingHorizontal: label ? s.sm : 0,
      paddingVertical: s.xs2, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: s.xs2 }}>
      {pressed && !disabled && <View pointerEvents="none" style={[StyleSheet.absoluteFill,
        { backgroundColor: fg, opacity: m3StateLayer.pressed }]} />}
      <View accessible={false} importantForAccessibility="no-hide-descendants">{icon(fg)}</View>
      {label !== undefined && <Text style={[m3Typography.labelLg, { color: fg, flexShrink: 1 }]}>{label}</Text>}
    </View>}
  </Pressable>;
}
