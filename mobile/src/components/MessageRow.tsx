/**
 * 归一（Unifold）安卓会话行（Material 3 list item）。
 *
 * 行的职责只有「一眼判断要不要读」：未读圆点 + 加粗发件人/主题、单行摘要（≤150 字，
 * 正文不进列表）、附件与分类标记、等宽数字的相对时间。行高 ≥72dp，整行可点；
 * TalkBack 用 `accessibilityActions` 提供「归档」「标为已读/未读」，读屏不必滑动。
 *
 * 滑动整理：左滑露出「归档」、右滑露出「标为已读/未读」，松手超过 72dp 触发。手势用
 * `PanResponder`（纯 JS，零新依赖），只在横向位移明显大于纵向时抢手势，纵向滚动不受影响。
 */
import { memo, useMemo, useRef } from 'react';
import { Animated, PanResponder, Pressable, StyleSheet, Text, View } from 'react-native';
import { Archive, CheckCircle2, Mail, MailOpen, Paperclip } from 'lucide-react-native';

import type { MessageSummary } from '@unifold/shared';

import { t } from '../i18n/mobileI18n';
import { useTheme } from '../theme/ThemeProvider';
import { space } from '../theme/tokens';
import { tabularNums, typeScale } from '../theme/typography';
import { AppBadge } from './ui/Primitives';

/** 行最小高度（紧凑三行列表 56dp，满足 ≥48dp 触控目标）与摘要字数上限。 */
export const MESSAGE_ROW_MIN_HEIGHT = 56;
export const SNIPPET_MAX_CHARS = 150;
/** 触发阈值 / 跟随上限 / 滑出距离（dp）。 */
const SWIPE_TRIGGER = 72;
const SWIPE_MAX = 112;
const SWIPE_OUT = 360;

/** 松手时的滑动判定：左滑归档、右滑切换已读，未过阈值回弹（`null`）。 */
export function swipeIntent(dx: number): 'archive' | 'toggleRead' | null {
  if (dx <= -SWIPE_TRIGGER) return 'archive';
  if (dx >= SWIPE_TRIGGER) return 'toggleRead';
  return null;
}

/** 后端时间戳可能是秒或毫秒，统一成毫秒。 */
function toEpochMs(value: number): number {
  return value > 1e11 ? value : value * 1000;
}

/** 列表里的相对时间：刚刚 / N 分钟前 / N 小时前 / N 天前，更早显示日期。 */
export function formatMessageTime(value: number, now: number = Date.now()): string {
  const at = toEpochMs(value);
  const minutes = Math.max(0, Math.floor((now - at) / 60_000));
  if (minutes < 1) return t('mail.list.justNow');
  if (minutes < 60) return t('mail.list.minutesAgo', { count: minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return t('mail.list.hoursAgo', { count: hours });
  const days = Math.floor(hours / 24);
  if (days < 7) return t('mail.list.daysAgo', { count: days });
  const date = new Date(at);
  return `${date.getMonth() + 1}/${date.getDate()}`;
}

export interface MessageRowProps {
  message: MessageSummary;
  /** 统一收件箱里用来区分来源邮箱（只在「所有收件箱」下传）。 */
  accountLabel?: string;
  /** 来源邮箱的品牌色圆点，与切换面板里的头像同色。 */
  accountColor?: string;
  /** 当前智能分类视图的徽章文案：列表接口不返回每封邮件的 `ai_category`，只在按分类筛选时标在行上。 */
  categoryLabel?: string;
  /** 宽屏主从视图里当前选中的会话（右侧已内嵌阅读页），选中行用 `selected` 底色并告知读屏。 */
  selected?: boolean;
  selectionMode?: boolean;
  actionsDisabled?: boolean;
  onLongPress?: (message: MessageSummary) => void;
  onPress: (message: MessageSummary) => void;
  onArchive: (message: MessageSummary) => void;
  onToggleRead: (message: MessageSummary) => void;
}

function MessageRowBase({ message, accountLabel, accountColor, categoryLabel, selected = false, selectionMode = false, actionsDisabled = false, onLongPress, onPress, onArchive, onToggleRead }: MessageRowProps) {
  const { colors, reduceMotion } = useTheme();
  const translateX = useRef(new Animated.Value(0)).current;
  const unread = !message.is_read;
  const sender = message.from_name || message.from_address || t('mail.list.unknownSender');
  const subject = message.subject || t('mail.list.noSubject');
  const snippet = message.snippet.length > SNIPPET_MAX_CHARS ? `${message.snippet.slice(0, SNIPPET_MAX_CHARS)}…` : message.snippet;
  const time = formatMessageTime(message.received_at);
  const readActionLabel = unread ? t('mail.toolbar.markRead') : t('mail.toolbar.markUnread');

  const panResponder = useMemo(() => {
    const settle = () => reduceMotion ? translateX.setValue(0) : Animated.spring(translateX, { toValue: 0, useNativeDriver: false, bounciness: 0 }).start();
    const slideOut = (direction: 1 | -1) =>
      reduceMotion ? translateX.setValue(0) : Animated.timing(translateX, { toValue: direction * SWIPE_OUT, duration: 160, useNativeDriver: false }).start(() => translateX.setValue(0));
    return PanResponder.create({
      onMoveShouldSetPanResponder: (_event, gesture) =>
        !selectionMode && !actionsDisabled && Math.abs(gesture.dx) > 12 && Math.abs(gesture.dx) > Math.abs(gesture.dy) * 1.5,
      onPanResponderMove: (_event, gesture) => translateX.setValue(Math.max(-SWIPE_MAX, Math.min(SWIPE_MAX, gesture.dx))),
      onPanResponderRelease: (_event, gesture) => {
        if (selectionMode || actionsDisabled) { settle(); return; }
        const intent = swipeIntent(gesture.dx);
        if (!intent) {
          settle();
          return;
        }
        slideOut(intent === 'archive' ? -1 : 1);
        if (intent === 'archive') onArchive(message);
        else onToggleRead(message);
      },
      onPanResponderTerminate: settle,
    });
  }, [actionsDisabled, message, onArchive, onToggleRead, reduceMotion, selectionMode, translateX]);

  const accessibilityLabel = [unread ? t('mail.list.unreadDot') : null, sender, subject, time, message.has_attachments ? t('mail.list.hasAttachments') : null]
    .filter(Boolean)
    .join(', ');

  return (
    <View
      style={[
        styles.row,
        {
          backgroundColor: selected ? colors.selected : colors.reading,
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: colors.outline,
        },
      ]}
    >
      <View style={styles.backdrop} pointerEvents="none">
        <View style={[styles.actionLayer, styles.actionLeft, { backgroundColor: colors.selected }]}>
          {unread ? <Mail size={18} color={colors.text} /> : <MailOpen size={18} color={colors.text} />}
          <Text numberOfLines={1} style={[typeScale.labelMedium, { color: colors.text }]}>
            {readActionLabel}
          </Text>
        </View>
        <View style={[styles.actionLayer, styles.actionRight, { backgroundColor: colors.accentSoft }]}>
          <Archive size={18} color={colors.accent} />
          <Text numberOfLines={1} style={[typeScale.labelMedium, { color: colors.accent }]}>
            {t('mail.toolbar.archive')}
          </Text>
        </View>
      </View>
      <Animated.View style={{ transform: [{ translateX }] }} {...panResponder.panHandlers}>
        <Pressable
          testID={`message-row-${message.id}`}
          accessibilityRole="button"
          accessibilityLabel={selectionMode ? `${accessibilityLabel}, ${selected ? t('mobile.inbox.selected') : t('mobile.inbox.notSelected')}` : accessibilityLabel}
          accessibilityState={{ selected }}
          accessibilityActions={actionsDisabled ? [] : [
            { name: 'archive', label: t('mail.toolbar.archive') },
            { name: 'toggleRead', label: readActionLabel },
          ]}
          onAccessibilityAction={(event) => {
            if (actionsDisabled) return;
            const name = event.nativeEvent.actionName;
            if (name === 'archive') onArchive(message);
            else if (name === 'toggleRead') onToggleRead(message);
          }}
          onPress={() => onPress(message)}
          onLongPress={() => onLongPress?.(message)}
          style={({ pressed }) => [
            styles.pressable,
            { backgroundColor: pressed ? colors.surfaceVariant : selected ? colors.selected : colors.reading },
          ]}
        >
          {selectionMode ? <CheckCircle2 size={22} color={selected ? colors.accent : colors.textFaint} fill={selected ? colors.accentSoft : 'transparent'} /> : <View style={[styles.dot, { backgroundColor: unread ? colors.accent : 'transparent' }]} />}
          <View style={styles.body}>
            <View style={styles.line}>
              <Text
                numberOfLines={1}
                style={[typeScale.titleSmall, styles.sender, { color: colors.text, fontWeight: unread ? '700' : '500' }]}
              >
                {sender}
              </Text>
              <Text style={[typeScale.labelMedium, tabularNums, { color: colors.textFaint }]}>{time}</Text>
            </View>
            <Text
              numberOfLines={1}
              style={[typeScale.bodyMedium, { color: unread ? colors.text : colors.textMuted, fontWeight: unread ? '600' : '400' }]}
            >
              {subject}
            </Text>
            <Text numberOfLines={1} style={[typeScale.bodySmall, { color: colors.textMuted }]}>
              {snippet}
            </Text>
            {accountLabel || message.has_attachments || categoryLabel ? (
              <View style={styles.meta}>
                {accountLabel ? (
                  <View style={styles.metaItem}>
                    <View style={[styles.accountDot, { backgroundColor: accountColor ?? colors.textFaint }]} />
                    <Text numberOfLines={1} style={[typeScale.labelSmall, { color: colors.textFaint }]}>
                      {accountLabel}
                    </Text>
                  </View>
                ) : null}
                {message.has_attachments ? (
                  <View style={styles.metaItem}>
                    <Paperclip size={12} color={colors.textFaint} />
                    <Text style={[typeScale.labelSmall, { color: colors.textFaint }]}>{t('mail.list.hasAttachments')}</Text>
                  </View>
                ) : null}
                {categoryLabel ? <AppBadge label={categoryLabel} testID={`message-row-category-${message.id}`} /> : null}
              </View>
            ) : null}
          </View>
        </Pressable>
      </Animated.View>
    </View>
  );
}

/** 列表行：`React.memo` 包裹，父级回调需用 `useCallback` 保持引用稳定。 */
export const MessageRow = memo(MessageRowBase);

const styles = StyleSheet.create({
  row: { overflow: 'hidden' },
  backdrop: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, flexDirection: 'row', justifyContent: 'space-between' },
  actionLayer: { flexDirection: 'row', alignItems: 'center', gap: space.xs, paddingHorizontal: space.lg },
  actionLeft: { flex: 1, justifyContent: 'flex-start' },
  actionRight: { flex: 1, justifyContent: 'flex-end' },
  pressable: {
    minHeight: MESSAGE_ROW_MIN_HEIGHT,
    flexDirection: 'row',
    gap: space.sm,
    paddingHorizontal: space.lg,
    paddingVertical: 6,
  },
  dot: { width: 8, height: 8, borderRadius: 4, marginTop: 6 },
  body: { flex: 1, gap: 1 },
  line: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  sender: { flex: 1 },
  meta: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: space.sm, marginTop: 2 },
  metaItem: { flexDirection: 'row', alignItems: 'center', gap: space.xs, maxWidth: '60%' },
  accountDot: { width: 6, height: 6, borderRadius: 3 },
});
