import { useMemo, type ReactNode } from 'react';
import { Modal, PanResponder, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../../theme/ThemeProvider';
import { m3Shape, m3Spacing } from '../../theme/m3Tokens';

export type M3BottomSheetProps = {
  visible: boolean;
  dismissLabel: string;
  children: ReactNode;
} & ({ onDismiss: () => void; onClose?: never } | { onClose: () => void; onDismiss?: never });

export function M3BottomSheet({ visible, onDismiss, onClose, dismissLabel, children }: M3BottomSheetProps) {
  const { m3Colors: colors, reduceMotion } = useTheme();
  const insets = useSafeAreaInsets();
  const dismiss = onDismiss ?? onClose;
  const drag = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponder: (_, { dx, dy }) => dy > 8 && dy > Math.abs(dx),
    onPanResponderRelease: (_, { dy }) => { if (dy >= 48) dismiss(); },
  }), [dismiss]);
  if (!visible) return null;
  return <Modal visible transparent statusBarTranslucent navigationBarTranslucent
    animationType={reduceMotion ? 'none' : 'slide'} onRequestClose={dismiss}>
    <View style={{ flex: 1, justifyContent: 'flex-end', paddingTop: insets.top + m3Spacing.xs2 }}>
      <Pressable accessibilityRole="button" accessibilityLabel={dismissLabel} onPress={dismiss}
        style={[StyleSheet.absoluteFill, { backgroundColor: colors.scrim, opacity: 0.32 }]} />
      <View style={{ maxHeight: '80%', backgroundColor: colors.surfaceContainerLow,
        borderTopLeftRadius: m3Shape.cornerLg, borderTopRightRadius: m3Shape.cornerLg,
        paddingBottom: insets.bottom, paddingLeft: insets.left, paddingRight: insets.right }}>
        <View {...drag.panHandlers} accessible={false}
          style={{ height: m3Spacing.xl, alignItems: 'center', justifyContent: 'center' }}>
          <View style={{ width: m3Spacing.lg, height: m3Spacing.base, borderRadius: m3Shape.cornerFull,
            backgroundColor: colors.outlineVariant }} />
        </View>
        <ScrollView keyboardShouldPersistTaps="handled" style={{ flexGrow: 0, flexShrink: 1 }}>
          {children}
        </ScrollView>
      </View>
    </View>
  </Modal>;
}
