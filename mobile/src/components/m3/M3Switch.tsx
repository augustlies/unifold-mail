import { Pressable, View, type SwitchProps } from 'react-native';
import { useTheme } from '../../theme/ThemeProvider';
import { m3Shape, m3Spacing } from '../../theme/m3Tokens';

export type M3SwitchProps = Pick<SwitchProps,
  'value' | 'onValueChange' | 'disabled' | 'accessibilityLabel' | 'accessibilityState' | 'testID'>;

/** 受控 M3 开关，保持 RN Switch 的 value/onValueChange/disabled 语义。 */
export function M3Switch({ value = false, onValueChange, disabled = false,
  accessibilityLabel, accessibilityState, testID }: M3SwitchProps) {
  const { m3Colors: c } = useTheme();
  const thumb = disabled ? c.onSurface + '61' : value ? c.onPrimary : c.outline;
  return <Pressable testID={testID} accessibilityRole="switch" accessibilityLabel={accessibilityLabel}
    accessibilityState={{ ...accessibilityState, checked: value, disabled }} disabled={disabled}
    onPress={() => onValueChange?.(!value)}
    android_ripple={{ color: (value ? c.onPrimary : c.onSurface) + '1F', borderless: false, foreground: true }}
    style={{ minWidth: 52, minHeight: m3Spacing.xl, justifyContent: 'center',
      borderRadius: m3Shape.cornerFull, overflow: 'hidden' }}>
    <View pointerEvents="none" style={{ width: 52, height: 32, borderRadius: m3Shape.cornerFull,
      borderWidth: value ? 0 : 2, borderColor: disabled ? c.onSurface + '1F' : c.outline,
      backgroundColor: disabled ? c.onSurface + '1F' : value ? c.primary : c.surfaceContainerHighest,
      justifyContent: 'center' }}>
      <View style={{ width: value ? 24 : 16, height: value ? 24 : 16,
        borderRadius: m3Shape.cornerFull, backgroundColor: thumb,
        position: 'absolute', left: value ? 24 : 6 }} />
    </View>
  </Pressable>;
}
