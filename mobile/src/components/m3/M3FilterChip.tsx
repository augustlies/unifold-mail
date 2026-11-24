import type { ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useTheme } from '../../theme/ThemeProvider';
import { m3Shape, m3Typography } from '../../theme/m3Tokens';

export function M3FilterChip({ label, selected, onPress, leadingIcon, testID }: {
  label: string; selected: boolean; onPress: () => void; leadingIcon?: (color: string) => ReactNode; testID?: string;
}) {
  const { m3Colors: colors } = useTheme();
  const ink = selected ? colors.onSecondaryContainer : colors.onSurfaceVariant;
  return <View style={{ minHeight: 48, justifyContent: 'center', alignSelf: 'center' }}>
    <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected }}
      onPress={onPress} hitSlop={{ top: 8, bottom: 8 }} android_ripple={{ color: ink + '1F' }}
      style={{ minHeight: 32, minWidth: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
        paddingHorizontal: 12, gap: 8, overflow: 'hidden', borderRadius: m3Shape.cornerSm,
        borderWidth: selected ? 0 : 1, borderColor: colors.outline,
        backgroundColor: selected ? colors.secondaryContainer : colors.surface }}>
      {selected ? <Text accessibilityElementsHidden style={{ color: ink, fontSize: 18 }}>✓</Text> : leadingIcon?.(ink)}
      <Text style={[m3Typography.labelLg, { color: ink }]}>{label}</Text>
    </Pressable>
  </View>;
}
