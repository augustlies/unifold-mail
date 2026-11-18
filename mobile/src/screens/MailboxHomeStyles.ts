/**
 * 归一（Unifold）安卓邮箱首页静态样式表（M9-FX2 从 `MailboxHomeScreen.tsx` 抽出）。
 *
 * 只放不随主题变化的布局数值（间距、圆角、最小高度、方向）；颜色一律由调用方从
 * `useTheme()` 语义角色现取，所以这里不出现任何 hex。抽出的原因是首页与账号二级
 * 文件夹页共用同一套行/瓷卡骨架，且首页卡片要压在 350 行以内。
 */
import { StyleSheet } from 'react-native';

import { MIN_TOUCH_SIZE, radius, space } from '../theme/tokens';

/** 邮箱首页与账号二级文件夹页共用的静态样式。 */
export const styles = StyleSheet.create({
  screen: { flex: 1 },
  appBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingBottom: space.sm },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: MIN_TOUCH_SIZE },
  iconButton: { width: MIN_TOUCH_SIZE, height: MIN_TOUCH_SIZE, alignItems: 'center', justifyContent: 'center', borderRadius: MIN_TOUCH_SIZE / 2 },
  listContent: { paddingHorizontal: space.lg, paddingTop: space.md, gap: space.sm },
  quickSection: { marginBottom: space.xs },
  quickGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  quickTile: { flexBasis: '48%', flexGrow: 1, minHeight: MIN_TOUCH_SIZE + space.xs, flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.md, borderRadius: radius.control, borderWidth: 1 },
  accountCard: { borderRadius: radius.card, borderWidth: 1 },
  accountMain: { minHeight: MIN_TOUCH_SIZE + space.sm, flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.md, paddingVertical: space.sm },
  accountText: { flex: 1 },
  commonSection: { marginTop: space.md, gap: space.sm },
  folderRow: { minHeight: MIN_TOUCH_SIZE, flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.md, borderRadius: radius.card, borderWidth: 1 },
  folderName: { flex: 1 },
  emptyState: { alignItems: 'center', justifyContent: 'center', gap: space.md, paddingVertical: space.xxl },
});
