import { Text, View } from 'react-native';
import { useTheme } from '../../theme/ThemeProvider';
import { m3Shape, m3Spacing, m3Typography } from '../../theme/m3Tokens';

export interface M3BadgeProps {
  testID?: string;
  count?: number;
  accessibilityLabel?: string;
}

/** 未指定 count 时显示圆点；数字超过 99 显示 99+。 */
export function M3Badge({ count, accessibilityLabel, testID }: M3BadgeProps) {
  const { m3Colors: c } = useTheme();
  const label = count === undefined ? undefined : count > 99 ? '99+' : String(Math.max(0, Math.floor(count)));
  return <View testID={testID} accessible={accessibilityLabel !== undefined || label !== undefined}
    accessibilityLabel={accessibilityLabel ?? label} style={{
      minWidth: label === undefined ? 6 : 16, minHeight: label === undefined ? 6 : 16,
      borderRadius: m3Shape.cornerFull, backgroundColor: c.errorContainer,
      paddingHorizontal: label === undefined ? 0 : m3Spacing.base,
      alignItems: 'center', justifyContent: 'center' }}>
    {label !== undefined && <Text style={[m3Typography.labelSm, { color: c.onErrorContainer }]}>{label}</Text>}
  </View>;
}
