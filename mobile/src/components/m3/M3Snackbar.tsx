import { useEffect, useRef } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { SnackbarOptions } from '../SnackbarHost';
import { useTheme } from '../../theme/ThemeProvider';
import { m3Shape, m3Typography } from '../../theme/m3Tokens';

export function M3Snackbar({ message, durationMs = 4000, actionLabel, onAction, onDismiss }: SnackbarOptions & {
  onDismiss: () => void;
}) {
  const { m3Colors: colors } = useTheme();
  const { bottom } = useSafeAreaInsets();
  const dismiss = useRef(onDismiss);
  useEffect(() => { dismiss.current = onDismiss; }, [onDismiss]);
  useEffect(() => {
    const timer = setTimeout(() => dismiss.current(), durationMs);
    return () => clearTimeout(timer);
  }, [durationMs, message]);
  return <View style={{ position: 'absolute', bottom: bottom + 16, left: 16, right: 16,
    minHeight: 48, paddingHorizontal: 16, flexDirection: 'row', gap: 8, alignItems: 'center',
    backgroundColor: colors.inverseSurface, borderRadius: m3Shape.cornerXs }}>
    <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={[m3Typography.bodyMd,
      { flex: 1, color: colors.inverseOnSurface }]}>{message}</Text>
    {actionLabel && <Pressable accessibilityRole="button" onPress={() => { onDismiss(); onAction?.(); }}
      android_ripple={{ color: colors.inversePrimary + '1F' }}
      style={{ minHeight: 48, minWidth: 48, justifyContent: 'center', alignItems: 'center' }}>
      <Text style={[m3Typography.labelLg, { color: colors.inversePrimary }]}>{actionLabel}</Text>
    </Pressable>}
  </View>;
}
