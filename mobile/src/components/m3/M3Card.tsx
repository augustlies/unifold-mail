import type { ReactNode } from 'react';
import { View } from 'react-native';
import { useTheme } from '../../theme/ThemeProvider';
import { m3Elevation, m3Shape, m3Spacing } from '../../theme/m3Tokens';

export function M3Card({ children, variant = 'filled', padding = m3Spacing.sm }: {
  children: ReactNode; variant?: 'filled' | 'outlined' | 'elevated'; padding?: number;
}) {
  const { m3Colors: colors } = useTheme();
  return <View style={{ padding, borderRadius: m3Shape.cornerMd,
    backgroundColor: variant === 'filled' ? colors.surfaceContainerHighest
      : variant === 'outlined' ? colors.surface : colors.surfaceContainerLow,
    borderColor: colors.outlineVariant, borderWidth: variant === 'outlined' ? 1 : 0,
    elevation: variant === 'elevated' ? m3Elevation.level1 : m3Elevation.level0,
  }}>{children}</View>;
}
