import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../../theme/ThemeProvider';
import { m3Shape, m3Typography } from '../../theme/m3Tokens';
import { M3Button, type M3ButtonProps } from './M3Button';

export function M3Dialog({ visible, onDismiss, title, body, actions, testID }: {
  testID?: string;
  visible: boolean; onDismiss: () => void; title: string; body: string;
  actions: readonly (Pick<M3ButtonProps, 'label' | 'disabled' | 'onPress' | 'testID' | 'leadingIcon'> & { variant?: 'text' | 'filled' })[];
}) {
  const { m3Colors: colors } = useTheme();
  const insets = useSafeAreaInsets();
  if (!visible) return null;
  const scrim = colors.scrim.replace(/^rgba\(([^,]+,[^,]+,[^,]+),[^)]+\)$/, 'rgb($1)');
  return <Modal transparent statusBarTranslucent navigationBarTranslucent visible onRequestClose={onDismiss}>
    <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', paddingTop: insets.top + 24,
      paddingBottom: insets.bottom + 24, paddingLeft: insets.left + 24, paddingRight: insets.right + 24 }}>
      <Pressable accessible={false} importantForAccessibility="no" onPress={onDismiss}
        style={[StyleSheet.absoluteFill, { backgroundColor: scrim, opacity: 0.32 }]} />
      <ScrollView testID={testID} accessibilityViewIsModal style={{ flexGrow: 0, width: '100%', maxWidth: 560,
        borderRadius: m3Shape.cornerXl, backgroundColor: colors.surfaceContainerHigh }}
        contentContainerStyle={{ padding: 24, gap: 16 }}>
        <Text accessibilityRole="header" style={[m3Typography.headlineSm, { color: colors.onSurface }]}>{title}</Text>
        <Text style={[m3Typography.bodyMd, { color: colors.onSurfaceVariant }]}>{body}</Text>
        <View style={{ marginTop: 8, flexDirection: 'row', flexWrap: 'wrap', gap: 8, justifyContent: 'flex-end' }}>
          {actions.map(action => <M3Button key={action.label} {...action} variant={action.variant ?? 'text'} />)}
        </View>
      </ScrollView>
    </View>
  </Modal>;
}
