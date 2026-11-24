import type { ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useTheme } from '../../theme/ThemeProvider';
import { m3Typography } from '../../theme/m3Tokens';

export function M3ListItem({ headline, supporting, lines = supporting ? 2 : 1, leading, trailing,
  divider, dividerInset = 16, onPress }: {
  headline: string; supporting?: string; lines?: 1 | 2 | 3; leading?: ReactNode; trailing?: ReactNode;
  divider?: boolean; dividerInset?: 16 | 72; onPress?: () => void;
}) {
  const { m3Colors: colors } = useTheme();
  const row = <View style={{ minHeight: { 1: 56, 2: 72, 3: 88 }[lines], paddingHorizontal: 16,
    paddingVertical: 8, flexDirection: 'row', gap: 16, alignItems: 'center', backgroundColor: colors.surface }}>
    {leading != null && <View style={{ width: 40, minHeight: 40, justifyContent: 'center' }}>{leading}</View>}
    <View style={{ flex: 1 }}>
      <Text style={[m3Typography.bodyLg, { color: colors.onSurface }]}>{headline}</Text>
      {supporting != null && <Text style={[m3Typography.bodyMd, { color: colors.onSurfaceVariant }]}>{supporting}</Text>}
    </View>
    {trailing}
  </View>;
  return <View>{onPress ? <Pressable accessibilityRole="button" onPress={onPress}
    android_ripple={{ color: colors.onSurface + '1F', foreground: true }}>{row}</Pressable> : row}
    {divider && <View style={{ height: 1, marginStart: dividerInset, backgroundColor: colors.outlineVariant }} />}
  </View>;
}
