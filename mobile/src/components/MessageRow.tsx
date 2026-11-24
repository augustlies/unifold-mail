import { m3Typography } from '../theme/m3Tokens';
import { memo, useMemo, useRef } from 'react';
import { Animated, PanResponder, Pressable, StyleSheet, Text, View } from 'react-native';
import { Archive, CheckCircle2, Mail, MailOpen, Paperclip, Star } from 'lucide-react-native';

import type { MessageSummary } from '@unifold/shared';

import { t } from '../i18n/mobileI18n';
import { useTheme } from '../theme/ThemeProvider';
import { avatarInitial, resolveAvatarTone } from '../theme/avatarTones';
import { formatCompactMessageTime } from '../screens/inboxGrouping';
import { space } from '../theme/tokens';
import { tabularNums, typeScale } from '../theme/typography';
import { AppBadge } from './ui/Primitives';

/** 行最小高度（宽松三层列表 82dp，满足 ≥48dp 触控目标）与摘要字数上限。 */
export const MESSAGE_ROW_MIN_HEIGHT = 82;
export const SNIPPET_MAX_CHARS = 150;
/** 触发阈值 / 跟随上限 / 滑出距离（dp）。 */
const SWIPE_TRIGGER = 88;
const SWIPE_MAX = 112;
const SWIPE_OUT = 360;

/** 松手时的滑动判定：左滑归档、右滑切换已读，未过阈值回弹（`null`）。 */
export function swipeIntent(dx: number): 'archive' | 'toggleRead' | null {
  if (dx <= -SWIPE_TRIGGER) return 'archive';
  if (dx >= SWIPE_TRIGGER) return 'toggleRead';
  return null;
}

/** 与审批卡片共用的紧凑日历时间。 */
export const formatMessageTime = formatCompactMessageTime;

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
  onToggleStar?: (message: MessageSummary) => void;
  onLongPress?: (message: MessageSummary) => void;
  onPress: (message: MessageSummary) => void;
  onArchive: (message: MessageSummary) => void;
  onToggleRead: (message: MessageSummary) => void;
}

function MessageRowBase({ message, accountLabel, accountColor, categoryLabel, selected = false, selectionMode = false, actionsDisabled = false, onToggleStar, onLongPress, onPress, onArchive, onToggleRead }: MessageRowProps) {
  const { m3Colors: colors, reduceMotion, skin, scheme } = useTheme();
  const translateX = useRef(new Animated.Value(0)).current;
  const unread = !message.is_read;
  const sender = message.from_name || message.from_address || t('mail.list.unknownSender');
  const tone = resolveAvatarTone(sender || message.from_address, skin, scheme);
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
        !selectionMode && !actionsDisabled && Math.abs(gesture.dx) > 16 && Math.abs(gesture.dx) > Math.abs(gesture.dy) * 1.8,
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
          backgroundColor: selected ? colors.secondaryContainer : colors.surface,
        },
      ]}
    >
      <View style={styles.backdrop} pointerEvents="none">
        <View style={[styles.actionLayer, styles.actionLeft, { backgroundColor: colors.secondaryContainer }]}>
          {unread ? <Mail size={18} color={colors.onSecondaryContainer} /> : <MailOpen size={18} color={colors.onSecondaryContainer} />}
          <Text numberOfLines={1} style={[typeScale.labelMedium, { color: colors.onSecondaryContainer }]}>
            {readActionLabel}
          </Text>
        </View>
        <View style={[styles.actionLayer, styles.actionRight, { backgroundColor: colors.primaryContainer }]}>
          <Archive size={18} color={colors.onPrimaryContainer} />
          <Text numberOfLines={1} style={[typeScale.labelMedium, { color: colors.onPrimaryContainer }]}>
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
            { backgroundColor: pressed ? colors.surfaceContainerHighest : selected ? colors.secondaryContainer : colors.surface },
          ]}
        >
          <View style={styles.avatarSlot}>
            {selectionMode ? <CheckCircle2 size={32} color={selected ? colors.primary : colors.onSurfaceVariant} fill={selected ? colors.primaryContainer : 'transparent'} /> :
              <View testID={`message-avatar-${message.id}`} style={[styles.avatar, { backgroundColor: tone.bg }]}>
                <Text style={{ color: tone.fg, fontSize: 17, fontWeight: '600' }}>{avatarInitial(sender)}</Text>
              </View>}
            {!selectionMode && unread ? <View testID={`message-unread-${message.id}`} style={[styles.dot, { backgroundColor: colors.primary, borderColor: colors.surface }]} /> : null}
          </View>
          <View style={styles.body}>
            <View style={styles.line}>
              <Text
                numberOfLines={1}
                style={[m3Typography.bodyLg, styles.sender, { color: colors.onSurface }]}
              >
                {sender}
              </Text>
              <Text style={[m3Typography.labelMd, tabularNums, { color: colors.onSurfaceVariant }]}>{time}</Text>
            </View>
            <View style={styles.line}>
              <Text numberOfLines={1} style={[styles.sender, m3Typography.titleMd, { color: colors.onSurface }]}>{subject}</Text>
              {message.has_attachments ? <Paperclip size={14} color={colors.onSurfaceVariant} /> : null}
            </View>
            <Text numberOfLines={2} style={[m3Typography.bodyMd, { color: colors.onSurfaceVariant }]}>{snippet}</Text>
            {accountLabel || categoryLabel ? (
              <View style={styles.meta}>
                {accountLabel ? (
                  <View style={styles.metaItem}>
                    <View style={[styles.accountDot, { backgroundColor: accountColor ?? colors.onSurfaceVariant }]} />
                    <Text numberOfLines={1} style={[typeScale.labelSmall, { color: colors.onSurfaceVariant }]}>
                      {accountLabel}
                    </Text>
                  </View>
                ) : null}
                {categoryLabel ? <AppBadge label={categoryLabel} testID={`message-row-category-${message.id}`} /> : null}
              </View>
            ) : null}
          </View>
          <Pressable testID={`message-star-${message.id}`} accessibilityRole="button"
            accessibilityLabel={t(message.is_starred ? 'mail.toolbar.unstar' : 'mail.toolbar.star')}
            accessibilityState={{ selected: message.is_starred, disabled: actionsDisabled || !onToggleStar }}
            disabled={actionsDisabled || !onToggleStar} style={styles.star}
            android_ripple={{ color: (message.is_starred ? colors.tertiary : colors.onSurfaceVariant) + '1F', foreground: true }}
            onPress={(event) => { event.stopPropagation(); if (!actionsDisabled) onToggleStar?.(message); }}>
            <Star size={24} color={message.is_starred ? colors.tertiary : colors.onSurfaceVariant}
              fill={message.is_starred ? colors.tertiary : 'transparent'} />
          </Pressable>
        </Pressable>
      </Animated.View>
      <View testID={`message-divider-${message.id}`} style={{ marginLeft: 72, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.outlineVariant }} />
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
    paddingVertical: 12,
  },
  avatarSlot: { width: 44, alignItems: 'center', paddingTop: 2 },
  avatar: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  dot: { position: 'absolute', left: 0, top: 0, width: 8, height: 8, borderRadius: 4, borderWidth: 1.5 },
  body: { flex: 1, gap: 3 },
  line: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  sender: { flex: 1 },
  star: { width: 48, height: 48, borderRadius: 24, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  meta: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: space.sm, marginTop: 2 },
  metaItem: { flexDirection: 'row', alignItems: 'center', gap: space.xs, maxWidth: '60%' },
  accountDot: { width: 6, height: 6, borderRadius: 3 },
});
