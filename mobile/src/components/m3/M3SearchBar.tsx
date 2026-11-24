import { Search, SlidersHorizontal, X } from 'lucide-react-native';
import { TextInput, View, type TextInputProps } from 'react-native';
import { useTheme } from '../../theme/ThemeProvider';
import { m3Shape, m3Spacing, m3Typography } from '../../theme/m3Tokens';
import { M3IconButton } from './M3IconButton';

export interface M3SearchBarProps {
  value: string;
  onTextChange: (value: string) => void;
  onFocus?: TextInputProps['onFocus'];
  onSubmitEditing?: TextInputProps['onSubmitEditing'];
  placeholder: string;
  accessibilityLabel?: string;
  testID?: string;
  clearLabel?: string;
  filter?: { accessibilityLabel: string; onPress: () => void };
}

export function M3SearchBar({ value, onTextChange, onFocus, onSubmitEditing, testID,
  placeholder, accessibilityLabel = placeholder, clearLabel, filter }: M3SearchBarProps) {
  const { m3Colors: colors } = useTheme();
  return <View style={{ minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: m3Spacing.xs2,
    paddingStart: m3Spacing.sm, paddingEnd: m3Spacing.xs2, borderRadius: m3Shape.cornerFull,
    backgroundColor: colors.surfaceContainerHighest }}>
    <View accessible={false} importantForAccessibility="no-hide-descendants" pointerEvents="none">
      <Search size={24} color={colors.onSurface} />
    </View>
    <TextInput testID={testID} accessibilityLabel={accessibilityLabel} value={value} onChangeText={onTextChange}
      onFocus={onFocus} onSubmitEditing={onSubmitEditing} returnKeyType="search"
      placeholder={placeholder} placeholderTextColor={colors.onSurfaceVariant}
      cursorColor={colors.primary} selectionColor={colors.primaryContainer} underlineColorAndroid="transparent"
      style={[m3Typography.bodyLg, { color: colors.onSurface, flex: 1, minHeight: 56,
        paddingVertical: m3Spacing.xs2, paddingHorizontal: 0 }]} />
    {!!value && clearLabel !== undefined && <M3IconButton accessibilityLabel={clearLabel}
      icon={color => <X color={color} size={24} />} onPress={() => onTextChange('')} />}
    {filter && <M3IconButton {...filter} icon={color => <SlidersHorizontal color={color} size={24} />} />}
  </View>;
}
