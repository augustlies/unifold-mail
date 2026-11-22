import { Pressable, ScrollView, StyleSheet, Text } from 'react-native';
import type { SmartCategory } from '../components/AccountFolderSheet';
import { t, type MobileTranslationKey } from '../i18n/mobileI18n';
import { useTheme } from '../theme/ThemeProvider';
import { typeScale } from '../theme/typography';

export interface InboxQuickFilter { unread?: boolean; category?: SmartCategory }
const filters: { id: string; label: MobileTranslationKey; value: InboxQuickFilter }[] = [
  { id: 'all', label: 'mobile.inbox.categoryAll', value: {} },
  { id: 'unread', label: 'mobile.home.unread', value: { unread: true } },
  { id: 'important', label: 'mail.smart.important', value: { category: 'important' } },
  { id: 'billing', label: 'mail.smart.billing', value: { category: 'billing' } },
  { id: 'promo', label: 'mail.smart.promo', value: { category: 'promo' } },
];
/** 收件箱局部互斥筛选；不改变从目录进入时的范围。 */
export function InboxFilterBar({ value, onChange }: { value: InboxQuickFilter; onChange: (value: InboxQuickFilter) => void }) {
  const { colors } = useTheme();
  return <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.bar} contentContainerStyle={styles.content}>
    {filters.map((filter) => {
      const selected = Boolean(value.unread) === Boolean(filter.value.unread) && value.category === filter.value.category;
      return <Pressable key={filter.id} testID={`inbox-filter-${filter.id}`} accessibilityRole="button"
        accessibilityState={{ selected }} hitSlop={{ top: 8, bottom: 8 }} onPress={() => onChange(filter.value)}
        style={({ pressed }) => [styles.chip, { backgroundColor: selected ? colors.accentSoft : colors.surface, opacity: pressed ? 0.6 : 1 }]}>
        <Text style={[typeScale.labelMedium, { color: selected ? colors.accent : colors.textMuted }]}>{t(filter.label)}</Text>
      </Pressable>;
    })}
  </ScrollView>;
}
const styles = StyleSheet.create({
  bar: { height: 44, flexGrow: 0 },
  content: { alignItems: 'center', paddingHorizontal: 16, gap: 8 },
  chip: { height: 32, borderRadius: 16, paddingHorizontal: 12, justifyContent: 'center' },
});
