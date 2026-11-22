import { ChevronDown } from 'lucide-react-native';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import type { Account } from '@unifold/shared';

import { ProviderAvatar } from '../components/BrandMark';
import { RecipientField, type RecipientFieldProps } from '../components/RecipientField';
import { AddressText } from '../components/ui/AddressText';
import { t } from '../i18n/mobileI18n';
import { useTheme } from '../theme/ThemeProvider';
import { MIN_TOUCH_SIZE, space } from '../theme/tokens';
import { typeScale } from '../theme/typography';

type Field = Pick<RecipientFieldProps, 'value' | 'onChange' | 'onRegisterSubmit'>;

interface ComposeHeaderProps {
  selected: Account | null;
  onSenderPress: () => void;
  client: RecipientFieldProps['client'];
  recipients: Record<'to' | 'cc' | 'bcc', Field>;
  onPendingChange: () => void;
  expanded: boolean;
  onToggle: () => void;
  disabled: boolean;
  focusTo: boolean;
  subject: string;
  onSubjectChange: (value: string) => void;
}

export function ComposeHeader({ selected, onSenderPress, client, recipients, onPendingChange, expanded, onToggle, disabled, focusTo, subject, onSubjectChange }: ComposeHeaderProps) {
  const { colors } = useTheme();
  const fieldProps = { compact: true, client, disabled, onPendingChange };
  return (
    <View>
    <Pressable testID="compose-sender" accessibilityRole="button" accessibilityLabel={t('mobile.compose.changeSender')} onPress={onSenderPress} style={({ pressed }) => [styles.senderRow, { borderBottomColor: colors.outline, opacity: pressed ? 0.7 : 1 }]}>
      {selected ? <ProviderAvatar email={selected.email_address} size={28} /> : null}
      <View style={styles.input}>
        <Text style={[typeScale.labelSmall, { color: colors.textFaint }]}>{t('compose.from')}</Text>
        {selected ? (
          <AddressText address={selected.email_address} style={[typeScale.bodyLarge, { color: colors.text }]} />
        ) : (
          <Text numberOfLines={1} style={[typeScale.bodyLarge, { color: colors.text }]}>{t('compose.noSendable')}</Text>
        )}
      </View>
      <ChevronDown size={20} color={colors.textMuted} />
    </Pressable>
      <RecipientField {...fieldProps} {...recipients.to} testID="compose-to" label={t('compose.to')} autoFocus={focusTo} accessory={
        <Pressable testID="compose-toggle-cc-bcc" accessibilityRole="button"
          accessibilityLabel={t(expanded ? 'mobile.compose.hideCcBcc' : 'mobile.compose.ccBccToggle')}
          accessibilityState={{ expanded, disabled }} disabled={disabled} onPress={onToggle}
          style={({ pressed }) => [styles.toggle, { opacity: pressed || disabled ? 0.6 : 1 }]}>
          <Text style={[typeScale.labelMedium, { color: colors.accent }]}>
            {t(expanded ? 'mobile.compose.collapseCcBcc' : 'mobile.compose.ccBccToggle')} {expanded ? '▴' : '▾'}
          </Text>
        </Pressable>
      } />
      {expanded ? <>
        <RecipientField {...fieldProps} {...recipients.cc} testID="compose-cc" label={t('compose.cc')} />
        <RecipientField {...fieldProps} {...recipients.bcc} testID="compose-bcc" label={t('compose.bcc')} />
      </> : null}
      <View style={[styles.line, { borderBottomColor: colors.outline }]}>
        <Text style={[typeScale.labelMedium, { color: colors.textMuted }]}>{t('compose.subject')}</Text>
        <TextInput testID="compose-subject" accessibilityLabel={t('compose.subject')} editable={!disabled}
          value={subject} onChangeText={onSubjectChange}
          style={[typeScale.bodyLarge, styles.input, styles.subject, { color: colors.text }]} />
      </View>
    </View>
  );
}

const line = { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: MIN_TOUCH_SIZE, borderBottomWidth: StyleSheet.hairlineWidth } as const;
const styles = StyleSheet.create({
  line,
  senderRow: line,
  input: { flex: 1, minWidth: 0 },
  subject: { minHeight: MIN_TOUCH_SIZE },
  toggle: { minHeight: MIN_TOUCH_SIZE, minWidth: MIN_TOUCH_SIZE, paddingHorizontal: space.sm, justifyContent: 'center', alignItems: 'center' },
});
