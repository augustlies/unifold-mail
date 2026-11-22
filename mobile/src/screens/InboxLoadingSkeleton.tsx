import { StyleSheet, View } from 'react-native';

import { useTheme } from '../theme/ThemeProvider';
import { t } from '../i18n/mobileI18n';
import { space } from '../theme/tokens';

/** 首次取信时占住列表行的位置，让首页结构先稳定下来。 */
export function InboxLoadingSkeleton() {
  const { colors } = useTheme();
  return (
    <View testID="inbox-loading-skeleton" accessibilityLabel={t('mail.list.loading')} accessible style={styles.list}>
      {Array.from({ length: 6 }, (_, index) => (
        <View key={index} testID={`inbox-loading-row-${index}`} style={[styles.row, { borderBottomColor: colors.outline }]}>
          <View style={[styles.dot, { backgroundColor: colors.accentSoft }]} />
          <View style={styles.content}>
            <View style={styles.topLine}>
              <View style={[styles.sender, { backgroundColor: colors.surfaceVariant }]} />
              <View style={[styles.time, { backgroundColor: colors.surfaceVariant }]} />
            </View>
            <View style={[styles.subject, { backgroundColor: colors.surfaceVariant }]} />
            <View style={[styles.snippet, { backgroundColor: colors.surfaceVariant }]} />
            <View style={[styles.snippet, { width: '65%', backgroundColor: colors.surfaceVariant }]} />
          </View>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { paddingHorizontal: space.lg },
  row: { minHeight: 82, flexDirection: 'row', gap: space.sm, paddingVertical: space.md, borderBottomWidth: StyleSheet.hairlineWidth },
  dot: { width: 40, height: 40, marginTop: 2, borderRadius: 20 },
  content: { flex: 1, justifyContent: 'center', gap: space.sm },
  topLine: { flexDirection: 'row', justifyContent: 'space-between', gap: space.lg },
  sender: { width: '48%', height: 14, borderRadius: 4 },
  time: { width: 42, height: 12, borderRadius: 4 },
  subject: { width: '72%', height: 12, borderRadius: 4 },
  snippet: { width: '88%', height: 10, borderRadius: 4 },
});
