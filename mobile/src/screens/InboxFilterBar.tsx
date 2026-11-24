import { M3FilterChip } from '../components/m3/M3FilterChip';
import { ScrollView, StyleSheet } from 'react-native';
import type { SmartCategory } from '../components/AccountFolderSheet';
import { t, type MobileTranslationKey } from '../i18n/mobileI18n';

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
  return <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.bar} contentContainerStyle={styles.content}>
    {filters.map((filter) => {
      const selected = Boolean(value.unread) === Boolean(filter.value.unread) && value.category === filter.value.category;
      return <M3FilterChip key={filter.id} label={t(filter.label)}
        selected={selected} onPress={() => onChange(filter.value)} />;
    })}
  </ScrollView>;
}
const styles = StyleSheet.create({
  bar: { minHeight: 48, flexGrow: 0 },
  content: { alignItems: 'center', paddingHorizontal: 16, gap: 8 },
});
