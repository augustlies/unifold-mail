/** 目录首页静态布局；颜色由使用处从主题取值。 */
import { StyleSheet } from 'react-native';
import { MIN_TOUCH_SIZE, radius, space } from '../theme/tokens';

export const styles = StyleSheet.create({
  screen: { flex: 1 },
  appBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: space.lg, paddingBottom: space.xs },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: MIN_TOUCH_SIZE },
  iconButton: { width: MIN_TOUCH_SIZE, height: MIN_TOUCH_SIZE, alignItems: 'center', justifyContent: 'center', borderRadius: radius.pill },
  listContent: { paddingHorizontal: space.md, paddingTop: space.xs, gap: space.sm },
  search: { minHeight: MIN_TOUCH_SIZE, flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.md, borderRadius: radius.control, borderWidth: 1 },
  sectionTitle: { marginBottom: space.xs },
  accountCard: { borderRadius: radius.card, borderWidth: 1, overflow: 'hidden' },
  quickRow: { minHeight: MIN_TOUCH_SIZE, flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.md },
  separator: { marginLeft: space.md + 20 + space.sm, borderBottomWidth: StyleSheet.hairlineWidth },
  smartHeader: { minHeight: MIN_TOUCH_SIZE, flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.md, borderRadius: radius.card, borderWidth: 1 },
  smartRow: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs, paddingTop: space.xs },
  smartChip: { minHeight: MIN_TOUCH_SIZE, paddingHorizontal: space.md, borderRadius: radius.pill, borderWidth: 1, justifyContent: 'center' },
  sectionHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  addButton: { minHeight: MIN_TOUCH_SIZE, flexDirection: 'row', alignItems: 'center', gap: space.xs, paddingHorizontal: space.sm },
  accountList: { gap: space.xs },
  dropMarker: { position: 'absolute', left: 0, right: 0, height: 2, borderRadius: radius.pill },
  dropAbove: { top: -2 },
  dropBelow: { bottom: -2 },
  accountHeader: { flexDirection: 'row', alignItems: 'center' },
  accountMain: { flex: 1, minHeight: MIN_TOUCH_SIZE, flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.sm, paddingVertical: space.xs },
  accountMainWithGrip: { paddingLeft: 0 },
  accountText: { flex: 1 },
  folderTree: { paddingLeft: space.md },
  folderRow: { minHeight: MIN_TOUCH_SIZE, flexDirection: 'row', alignItems: 'center', gap: space.md, paddingRight: space.md, borderTopWidth: StyleSheet.hairlineWidth },
  folderName: { flex: 1 },
  state: { alignItems: 'center', justifyContent: 'center', gap: space.sm, padding: space.md },
});
