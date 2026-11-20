import { memo, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { ChevronDown, ChevronUp, Copy, Star, Tag } from 'lucide-react-native';
import type { MessageDetail, UnifoldClient } from '@unifold/shared';

import { AttachmentList } from '../components/AttachmentList';
import { OtpCodeBanner } from '../components/OtpCodeBanner';
import { SafeEmailWebView } from '../components/SafeEmailWebView';
import { showSnackbar } from '../components/SnackbarHost';
import { AddressText } from '../components/ui/AddressText';
import { t } from '../i18n/mobileI18n';
import { extractOtpCode } from '../security/otpCode';
import { useTheme } from '../theme/ThemeProvider';
import { MIN_TOUCH_SIZE, space } from '../theme/tokens';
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
  detail: MessageDetail;
  client: UnifoldClient | null;
  otpCategory: boolean;
  accountLabel: string;
  online: boolean;
  starred: boolean;
  onToggleStar: (message: MessageDetail['message']) => void;
  onCategorize: (message: MessageDetail['message']) => void;
}

/** One fully expanded message in a thread, including per-message actions and copyable headers. */
export const ThreadEntry = memo(function ThreadEntry({ detail, client, otpCategory, accountLabel, online, starred, onToggleStar, onCategorize }: ThreadEntryProps) {
  const { colors } = useTheme();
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

  return (
    <View testID={`thread-entry-${message.id}`} style={[styles.entry, { borderBottomColor: colors.outline }]}>
      <View style={styles.entryHead}>
        <View style={[styles.avatar, { backgroundColor: colors.selected }]}>
          <Text style={[typeScale.labelLarge, { color: colors.text }]}>{Array.from(sender)[0]?.toUpperCase() ?? '?'}</Text>
        </View>
        <View style={styles.entryText}>
          <Text style={[typeScale.bodyMedium, styles.sender, { color: colors.text }]}>{sender}</Text>
          <Text selectable style={[typeScale.labelSmall, styles.address, { color: colors.textMuted }]}>{message.from_address}</Text>
        </View>
        <Text style={[typeScale.labelSmall, tabularNums, { color: colors.textMuted }]}>{formatFullDate(message.received_at || message.sent_at)}</Text>
        <Pressable testID={`thread-star-${message.id}`} accessibilityRole="button" accessibilityLabel={starred ? t('mail.toolbar.unstar') : t('mail.toolbar.star')}
          accessibilityState={{ selected: starred, disabled: !online }} disabled={!online} onPress={() => onToggleStar(message)} style={[styles.action, { opacity: online ? 1 : 0.38 }]}>
          <Star size={20} color={starred ? colors.warning : colors.text} fill={starred ? colors.warning : 'transparent'} />
        </Pressable>
        <Pressable testID={`thread-categorize-${message.id}`} accessibilityRole="button" accessibilityLabel={t('mobile.thread.categorizeMessage', { sender })}
          accessibilityState={{ disabled: !online }} disabled={!online} onPress={() => onCategorize(message)} style={[styles.action, { opacity: online ? 1 : 0.38 }]}>
          <Tag size={18} color={colors.textMuted} />
        </Pressable>
      </View>
      <View style={styles.entryBody}>
        <Text style={[typeScale.labelSmall, { color: colors.textMuted }]}>{t('mail.reader.to', { recipients: to.map((item) => item.address).join(', ') || t('mail.reader.emptyValue') })}</Text>
        <Pressable testID={`thread-headers-toggle-${message.id}`} accessibilityRole="button" accessibilityState={{ expanded }}
          accessibilityLabel={expanded ? t('mobile.thread.hideHeaders') : t('mobile.thread.showHeaders')} onPress={() => setExpanded((value) => !value)} style={styles.headersToggle}>
          <Text style={[typeScale.labelMedium, { color: colors.accent }]}>{expanded ? t('mobile.thread.hideHeaders') : t('mobile.thread.showHeaders')}</Text>
          {expanded ? <ChevronUp size={16} color={colors.accent} /> : <ChevronDown size={16} color={colors.accent} />}
        </Pressable>
        {expanded ? (
          <View testID={`thread-headers-${message.id}`} style={[styles.headers, { backgroundColor: colors.surfaceVariant }]}>
            {addressLine(t('mobile.thread.headerFrom'), [{ name: message.from_name, address: message.from_address }])}
            {addressLine(t('mobile.thread.headerTo'), to)}
            {addressLine(t('mobile.thread.headerCc'), cc)}
            {addressLine(t('mobile.thread.headerReplyTo'), replyTo)}
            <Text style={[typeScale.bodySmall, { color: colors.text }]}>{t('mobile.thread.headerDate', { date: formatFullDate(message.sent_at || message.received_at) })}</Text>
            <Text selectable style={[typeScale.bodySmall, { color: colors.text }]}>{t('mobile.thread.headerAccount', { account: accountLabel || message.account_id })}</Text>
          </View>
        ) : null}
        {code ? <OtpCodeBanner code={code} source={sender} /> : otpCategory ? <Text style={[typeScale.labelSmall, { color: colors.textMuted }]}>{t('mobile.thread.otpManual')}</Text> : null}
        {detail.body_html ? <SafeEmailWebView html={detail.body_html} plainText={detail.body_plain} title={t('mail.reader.bodyTitleWithId', { id: message.id })} /> : (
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
  entry: { borderBottomWidth: StyleSheet.hairlineWidth },
  entryHead: { minHeight: MIN_TOUCH_SIZE, flexDirection: 'row', alignItems: 'center', gap: space.xs, paddingVertical: space.xs },
  avatar: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  entryText: { flex: 1, minWidth: 0, gap: 2 },
  sender: { fontWeight: '600' },
  address: { flexShrink: 1 },
  action: { width: MIN_TOUCH_SIZE, height: MIN_TOUCH_SIZE, alignItems: 'center', justifyContent: 'center' },
  entryBody: { gap: space.md, paddingBottom: space.lg },
  headersToggle: { minHeight: MIN_TOUCH_SIZE, flexDirection: 'row', alignItems: 'center', gap: space.xs },
  headers: { gap: space.sm, padding: space.md, borderRadius: 12 },
  detailLine: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  detailLabel: { width: 64, paddingTop: 3 },
  addressList: { flex: 1, gap: space.xs },
  copyAddress: { minHeight: MIN_TOUCH_SIZE, flexDirection: 'row', alignItems: 'center', gap: space.sm },
  fullAddress: { flex: 1, flexWrap: 'wrap' },
  plain: { gap: space.sm },
  textAction: { minHeight: MIN_TOUCH_SIZE, justifyContent: 'center' },
});
