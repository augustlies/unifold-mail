import { StatusBar } from 'expo-status-bar';
import { StyleSheet, Text, useColorScheme, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';

/**
 * 归一品牌令牌（DESIGN.md 的 hex 值，浅色 / 深色两套）。
 * M9-T02 会把它们迁到 src/theme/tokens.ts 并接入主题 Provider。
 */
const palette = {
  light: {
    background: '#FFFFFF',
    surface: '#FFFCF8',
    text: '#1A1816',
    muted: '#5C5854',
    border: '#E8E4DE',
  },
  dark: {
    background: '#121110',
    surface: '#181716',
    text: '#EDEDED',
    muted: '#A39E98',
    border: '#2C2A28',
  },
} as const;

function HomePlaceholder() {
  const insets = useSafeAreaInsets();
  const scheme = useColorScheme();
  const c = scheme === 'dark' ? palette.dark : palette.light;
  return (
    <View
      style={[
        styles.screen,
        {
          backgroundColor: c.background,
          paddingTop: insets.top + 16,
          paddingBottom: insets.bottom + 16,
          paddingLeft: 24 + insets.left,
          paddingRight: 24 + insets.right,
        },
      ]}
    >
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
      <Text accessibilityRole="header" style={[styles.wordmark, { color: c.text }]}>
        归一
      </Text>
      <Text style={[styles.tagline, { color: c.muted }]}>AI 邮件安全网关</Text>
      <View style={[styles.card, { backgroundColor: c.surface, borderColor: c.border }]}>
        <Text style={[styles.cardTitle, { color: c.text }]}>安卓客户端骨架已就位</Text>
        <Text style={[styles.cardBody, { color: c.muted }]}>
          登录、收件箱与发信审批界面将在后续里程碑接入。
        </Text>
      </View>
    </View>
  );
}

export function App() {
  return (
    <GestureHandlerRootView style={styles.root}>
      <SafeAreaProvider>
        <HomePlaceholder />
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  screen: { flex: 1, gap: 8 },
  wordmark: { fontFamily: 'serif', fontSize: 28, fontWeight: '700', letterSpacing: 0.3 },
  tagline: { fontSize: 14, lineHeight: 21 },
  card: { marginTop: 24, borderWidth: 1, borderRadius: 6, padding: 20, gap: 8 },
  cardTitle: { fontSize: 16, fontWeight: '600', lineHeight: 24 },
  cardBody: { fontSize: 14, lineHeight: 21 },
});
