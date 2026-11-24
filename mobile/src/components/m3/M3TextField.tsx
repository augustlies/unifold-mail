import { Text, TextInput, useWindowDimensions, View, type TextInputProps } from 'react-native';
import { useState } from 'react';
import { useTheme } from '../../theme/ThemeProvider';
import { m3Shape, m3Spacing, m3Typography } from '../../theme/m3Tokens';

export interface M3TextFieldProps extends TextInputProps {
  label?: string;
  hint?: string;
  error?: string | null;
  accessibilityHint?: string;
}

export function M3TextField({
  label, hint, error, value, defaultValue, placeholder, accessibilityLabel, accessibilityHint, onFocus, onBlur, onChangeText,
  multiline, style, editable = true, ...props
}: M3TextFieldProps) {
  const { m3Colors: colors } = useTheme();
  const { fontScale } = useWindowDimensions();
  const [focused, setFocused] = useState(false);
  const [uncontrolled, setUncontrolled] = useState(defaultValue ?? '');
  const active = focused && editable;
  const floating = active || !!(value ?? uncontrolled);
  const labelColor = active ? colors.primary : colors.onSurfaceVariant;
  const notch = label === undefined ? 0 : m3Typography.bodySm.lineHeight * fontScale / 2;

  return <View style={{ paddingTop: notch }}>
    <View style={{ minHeight: 56, justifyContent: 'center', paddingHorizontal: m3Spacing.sm,
      borderColor: error ? colors.error : active ? colors.primary : colors.outline, borderWidth: active || !!error ? 2 : 1,
      borderTopLeftRadius: m3Shape.cornerXs, borderTopRightRadius: m3Shape.cornerXs,
      backgroundColor: colors.surface }}>
      <TextInput {...props} value={value} defaultValue={defaultValue} editable={editable}
        accessibilityLabel={accessibilityLabel ?? label ?? placeholder} accessibilityHint={accessibilityHint ?? error ?? hint} multiline={multiline}
        onFocus={event => { setFocused(true); onFocus?.(event); }}
        onBlur={event => { setFocused(false); onBlur?.(event); }}
        onChangeText={text => { if (value === undefined) setUncontrolled(text); onChangeText?.(text); }}
        placeholder={!floating && label !== undefined ? label : placeholder}
        placeholderTextColor={labelColor} underlineColorAndroid="transparent"
        cursorColor={colors.primary} selectionColor={colors.primaryContainer}
        style={[m3Typography.bodyLg, { color: colors.onSurface, paddingHorizontal: 0,
          paddingVertical: m3Spacing.xs, textAlignVertical: multiline ? 'top' : 'center',
          ...(floating || label === undefined ? {} : m3Typography.labelLg) }, style]} />
      {label !== undefined && <View pointerEvents="none"
        style={{ position: 'absolute', start: m3Spacing.xs, top: -notch - (active ? 2 : 1),
          maxWidth: '90%', backgroundColor: colors.surface, paddingHorizontal: m3Spacing.base }}>
        <Text numberOfLines={1} style={[m3Typography.bodySm,
          { color: labelColor, includeFontPadding: false }]}>{label}</Text>
      </View>}
    </View>
    {error ? <Text style={[m3Typography.bodySm, { color: colors.error, paddingTop: m3Spacing.base }]}>{error}</Text> : hint ? <Text style={[m3Typography.bodySm, { color: colors.onSurfaceVariant, paddingTop: m3Spacing.base }]}>{hint}</Text> : null}
  </View>;
}
