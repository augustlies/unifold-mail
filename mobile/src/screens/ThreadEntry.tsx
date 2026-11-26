import { memo, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { ChevronDown, ChevronUp, Copy, Star, Tag } from 'lucide-react-native';
import type { MessageDetail, TranslateMessagePayload, UnifoldClient } from '@unifold/shared';

import { AttachmentList } from '../components/AttachmentList';
import { OtpCodeBanner } from '../components/OtpCodeBanner';
import { SafeEmailWebView } from '../components/SafeEmailWebView';
import { showSnackbar } from '../components/SnackbarHost';
import { avatarInitial, resolveAvatarTone } from '../theme/avatarTones';
import { formatCompactMessageTime } from './inboxGrouping';
import { t } from '../i18n/mobileI18n';
import { extractOtpCode } from '../security/otpCode';
import { useTheme } from '../theme/ThemeProvider';
import { MIN_TOUCH_SIZE, radius, space } from '../theme/tokens';
import { tabularNums, typeScale } from '../theme/typography';

type Address = { name?: string; address?: string };

function parseAddresses(value: string): Address[] {
  try {
    const result = JSON.parse(value || '[]') as Address[];
    return Array.isArray(result) ? result.filter((item) => typeof item.address === 'string' && item.address.length > 0) : [];
  } catch { return []; }
}

function formatFullDate(value: number): string {
  if (!value) return t('mail.reader.emptyValue');
  const date = new Date(value > 1e11 ? value : value * 1000);
  return Number.isNaN(date.getTime()) ? t('mail.reader.emptyValue') : date.toLocaleString();
}

export interface ThreadEntryProps {
  collapsed?: boolean;
  onToggleCollapse?: () => void;
  detail: MessageDetail;
  client: UnifoldClient | null;
  otpCategory: boolean;
  accountLabel: string;
  online: boolean;
  starred: boolean;
  onToggleStar: (message: MessageDetail['message']) => void;
  onCategorize: (message: MessageDetail['message']) => void;
  translated?: TranslateMessagePayload;
}

/** One fully expanded message in a thread, including per-message actions and copyable headers. */
export const ThreadEntry = memo(function ThreadEntry({ detail, client, otpCategory, accountLabel, online, starred, onToggleStar, onCategorize, collapsed = false, onToggleCollapse, translated }: ThreadEntryProps) {
  const { colors, skin, scheme } = useTheme();
  const [expanded, setExpanded] = useState(false);
  const message = detail.message;
  const sender = message.from_name || message.from_address || t('mail.reader.unknownSender');
  const to = useMemo(() => parseAddresses(message.to_json), [message.to_json]);
  const cc = useMemo(() => parseAddresses(message.cc_json), [message.cc_json]);
  const replyTo = useMemo(() => parseAddresses(message.reply_to_json), [message.reply_to_json]);
  const code = useMemo(() => extractOtpCode(detail.body_plain || detail.body_html, message.subject), [detail, message.subject]);
  const copyAddress = (address: string) => void Clipboard.setStringAsync(address).then(
    () => showSnackbar({ message: t('mobile.thread.addressCopied') }),
    () => showSnackbar({ message: t('mobile.thread.copyFailed') }),
  );
  const copyBody = () => void Clipboard.setStringAsync(detail.body_plain).then(
    () => showSnackbar({ message: t('mobile.thread.bodyCopied') }),
    () => showSnackbar({ message: t('mobile.thread.copyFailed') }),
  );
  const addressLine = (label: string, entries: Address[]) => (
    <View style={styles.detailLine}>
      <Text style={[typeScale.labelSmall, styles.detailLabel, { color: colors.textMuted }]}>{label}</Text>
      <View style={styles.addressList}>
        {entries.length ? entries.map((item, index) => (
          <Pressable key={`${item.address}-${index}`} testID={`thread-copy-address-${message.id}-${label}-${index}`} accessibilityRole="button"
            accessibilityLabel={t('mobile.thread.copyAddress', { address: item.address })} onPress={() => copyAddress(item.address!)}
            style={styles.copyAddress}>
            <Text selectable style={[typeScale.bodySmall, styles.fullAddress, { color: colors.text }]}>
              {item.name ? `${item.name} <${item.address}>` : item.address}
            </Text>
            <Copy size={14} color={colors.textMuted} />
          </Pressable>
        )) : <Text style={[typeScale.bodySmall, { color: colors.textFaint }]}>{t('mail.reader.emptyValue')}</Text>}
      </View>
    </View>
  );

  const tone = resolveAvatarTone(sender || message.from_address, skin, scheme);
  const time = formatCompactMessageTime(message.received_at || message.sent_at);
  if (collapsed) return (
    <Pressable testID={`thread-entry-collapsed-${message.id}`} accessibilityRole="button" accessibilityLabel={t('mobile.thread.expandEntry')}
      onPress={onToggleCollapse} style={[styles.collapsed, { backgroundColor: colors.surface, borderColor: colors.rim }]}>
      <View style={[styles.avatar, { width: 32, height: 32, borderRadius: 16, backgroundColor: tone.bg }]}><Text style={{ color: tone.fg, fontWeight: '600' }}>{avatarInitial(sender)}</Text></View>
      <View style={styles.entryText}>
        <Text numberOfLines={1} style={[styles.sender, { color: colors.text }]}>{sender}</Text>
        <Text numberOfLines={1} style={[typeScale.bodySmall, { color: colors.textMuted }]}>{message.snippet}</Text>
      </View>
      <Text style={[typeScale.labelSmall, tabularNums, { color: colors.textMuted }]}>{time}</Text>
    </Pressable>
  );
  return (
    <View testID={`thread-entry-${message.id}`} style={[styles.entry, { backgroundColor: colors.reading, borderColor: colors.outline }]}>
      <View style={styles.entryHead}>
        <Pressable disabled={!onToggleCollapse} onPress={onToggleCollapse} accessibilityRole="button"
          accessibilityLabel={t('mobile.thread.collapseMessage', { name: sender })} style={styles.senderButton}>
          <View style={[styles.avatar, { backgroundColor: tone.bg }]}>
            <Text style={[typeScale.labelLarge, { color: tone.fg }]}>{avatarInitial(sender)}</Text>
          </View>
          <Text numberOfLines={1} style={[styles.sender, styles.entryText, { color: colors.text }]}>{sender}</Text>
        </Pressable>
        <Text style={[typeScale.labelSmall, tabularNums, { color: colors.textMuted }]}>{time}</Text>
        <Pressable testID={`thread-star-${message.id}`} accessibilityRole="button" accessibilityLabel={starred ? t('mail.toolbar.unstar') : t('mail.toolbar.star')}
          accessibilityState={{ selected: starred, disabled: !online }} disabled={!online} onPress={() => onToggleStar(message)} style={[styles.action, { opacity: online ? 1 : 0.38 }]}>
          <Star size={20} color={starred ? colors.warning : colors.text} fill={starred ? colors.warning : 'transparent'} />
        </Pressable>
      </View>
      <View style={styles.entryBody}>
        <View style={styles.recipientRow}>
          <Text numberOfLines={1} style={[styles.entryText, { fontSize: 12, color: colors.textMuted }]}>{t('mobile.thread.toRecipient', { name: to[0]?.name || to[0]?.address || t('mail.reader.emptyValue') })}</Text>
          <Pressable testID={`thread-headers-toggle-${message.id}`} accessibilityRole="button" accessibilityState={{ expanded }} hitSlop={12}
            accessibilityLabel={expanded ? t('mobile.thread.hideDetails') : t('mobile.thread.details')} onPress={() => setExpanded((value) => !value)} style={styles.headersToggle}>
            <Text style={{ fontSize: 12, color: colors.accent }}>{expanded ? t('mobile.thread.hideDetails') : t('mobile.thread.details')}</Text>
            {expanded ? <ChevronUp size={14} color={colors.accent} /> : <ChevronDown size={14} color={colors.accent} />}
          </Pressable>
        </View>
        {expanded ? (
          <View testID={`thread-headers-${message.id}`} style={[styles.headers, { backgroundColor: colors.surfaceVariant }]}>
            {addressLine(t('mobile.thread.headerFrom'), [{ name: message.from_name, address: message.from_address }])}
            {addressLine(t('mobile.thread.headerTo'), to)}
            {addressLine(t('mobile.thread.headerCc'), cc)}
            {addressLine(t('mobile.thread.headerReplyTo'), replyTo)}
            <Text style={[typeScale.bodySmall, { color: colors.text }]}>{t('mobile.thread.headerDate', { date: formatFullDate(message.sent_at || message.received_at) })}</Text>
            <Text selectable style={[typeScale.bodySmall, { color: colors.text }]}>{t('mobile.thread.headerAccount', { account: accountLabel || message.account_id })}</Text>
            <Pressable testID={`thread-categorize-${message.id}`} accessibilityRole="button" accessibilityLabel={t('mobile.thread.categorizeMessage', { sender })}
              accessibilityState={{ disabled: !online }} disabled={!online} onPress={() => onCategorize(message)} style={[styles.textAction, styles.recipientRow, { opacity: online ? 1 : 0.38 }]}>
              <Tag size={16} color={colors.accent} /><Text style={[typeScale.bodySmall, { color: colors.accent }]}>{t('mail.recategorize.menuLabel')}</Text>
            </Pressable>
          </View>
        ) : null}
        {code ? <OtpCodeBanner code={code} source={sender} /> : otpCategory ? <Text style={[typeScale.labelSmall, { color: colors.textMuted }]}>{t('mobile.thread.otpManual')}</Text> : null}
        {translated ? (
          <View testID={`thread-translated-${message.id}`} style={styles.plain}>
            <Text style={[typeScale.labelSmall, { color: colors.accent }]}>{t('mail.translate.translated')}</Text>
            {translated.subject ? <Text selectable style={[typeScale.titleMedium, { color: colors.text }]}>{translated.subject}</Text> : null}
            {translated.html ? <SafeEmailWebView key={`${message.id}:translated:${translated.target_locale}`} html={translated.html} plainText={translated.text} title={t('mail.reader.bodyTitleWithId', { id: message.id })} /> : (
              <Text selectable style={[typeScale.bodyMedium, { color: colors.text }]}>{translated.text}</Text>
            )}
          </View>
        ) : detail.body_html ? <SafeEmailWebView key={`${message.id}:original`} html={detail.body_html} plainText={detail.body_plain} title={t('mail.reader.bodyTitleWithId', { id: message.id })} /> : (
          <View style={styles.plain}>
            <Text style={[typeScale.labelSmall, { color: colors.textFaint }]}>{t('mobile.thread.plainOnly')}</Text>
            <Text selectable style={[typeScale.bodyMedium, { color: colors.text }]}>{detail.body_plain || t('mail.reader.noSnippet')}</Text>
            <Pressable accessibilityRole="button" accessibilityLabel={t('mobile.thread.copyBody')} onPress={copyBody} style={styles.textAction}>
              <Text style={[typeScale.labelLarge, { color: colors.accent }]}>{t('mobile.thread.copyBody')}</Text>
            </Pressable>
          </View>
        )}
        <AttachmentList attachments={detail.attachments} client={client} />
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  entry: { borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.row, paddingHorizontal: space.md },
  collapsed: { flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.md, borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.row },
  senderButton: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: space.sm },
  recipientRow: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  entryHead: { minHeight: MIN_TOUCH_SIZE, flexDirection: 'row', alignItems: 'center', gap: space.xs, paddingVertical: space.xs },
  avatar: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  entryText: { flex: 1, minWidth: 0, gap: 2 },
  sender: { fontSize: 15, fontWeight: '700' },
  address: { flexShrink: 1 },
  action: { width: MIN_TOUCH_SIZE, height: MIN_TOUCH_SIZE, alignItems: 'center', justifyContent: 'center' },
  entryBody: { gap: space.md, paddingBottom: space.lg },
  headersToggle: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  headers: { gap: space.sm, padding: space.md, borderRadius: 12 },
  detailLine: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  detailLabel: { width: 64, paddingTop: 3 },
  addressList: { flex: 1, gap: space.xs },
  copyAddress: { minHeight: MIN_TOUCH_SIZE, flexDirection: 'row', alignItems: 'center', gap: space.sm },
  fullAddress: { flex: 1, flexWrap: 'wrap' },
  plain: { gap: space.sm },
  textAction: { minHeight: MIN_TOUCH_SIZE, justifyContent: 'center' },
});
