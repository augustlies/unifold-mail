import { M3BottomSheet } from './m3/M3BottomSheet';
import { M3Switch } from './m3/M3Switch';
import type { ReactNode } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Forward, Mail, Reply, ReplyAll, Star, Tag } from 'lucide-react-native';
import type { RecategorizeTarget } from '@unifold/shared';

import { t } from '../i18n/mobileI18n';
import { useTheme } from '../theme/ThemeProvider';
import { MIN_TOUCH_SIZE, radius, space } from '../theme/tokens';
import { typeScale } from '../theme/typography';
import { SheetScrim, SheetSurface } from './ui/Surfaces';

type SheetProps = { open: boolean; onClose: () => void; disabled: boolean };
type ComposeMode = 'reply' | 'replyAll' | 'forward';
const TARGETS: RecategorizeTarget[] = ['important', 'promo', 'billing', 'otp', 'other', 'junk'];

function ActionSheet({ open, onClose, testID, title, children }: Omit<SheetProps, 'disabled'> & {
  testID: string; title: string; children: ReactNode;
}) {
  const { colors, reduceMotion } = useTheme();
  if (testID !== 'recategorize-sheet') return <M3BottomSheet visible={open} onDismiss={onClose} dismissLabel={t('mobile.inbox.close')}>
    <View testID={testID}><Text accessibilityRole="header" style={[typeScale.titleMedium, styles.title, { color: colors.text }]}>{title}</Text>{children}</View>
  </M3BottomSheet>;
  return (
    <Modal visible={open} transparent animationType={reduceMotion ? 'none' : 'slide'} statusBarTranslucent onRequestClose={onClose}>
      <View style={styles.root}>
        <SheetScrim testID={testID === 'recategorize-sheet' ? 'recategorize-scrim' : undefined} accessibilityLabel={t('mobile.inbox.close')} onPress={onClose} />
        <SheetSurface testID={testID} style={styles.surface}>
          <View style={[styles.handle, { backgroundColor: colors.outline }]} />
          <Text accessibilityRole="header" style={[typeScale.titleMedium, styles.title, { color: colors.text }]}>{title}</Text>
          <ScrollView>{children}</ScrollView>
        </SheetSurface>
      </View>
    </Modal>
  );
}

function ActionRow({ testID, label, icon: Icon, disabled, onPress }: {
  testID: string; label: string; icon?: typeof Reply; disabled: boolean; onPress: () => void;
}) {
  const { colors } = useTheme();
  return (
    <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled }} disabled={disabled}
      onPress={onPress} style={({ pressed }) => [styles.row, { opacity: disabled ? 0.38 : 1, backgroundColor: pressed ? colors.surfaceVariant : 'transparent' }]}>
      {Icon ? <Icon size={20} color={colors.text} /> : null}
      <Text style={[typeScale.bodyLarge, styles.label, { color: colors.text }]}>{label}</Text>
    </Pressable>
  );
}

export function ThreadReplySheet({ onCompose, disabled, ...sheet }: SheetProps & { onCompose: (mode: ComposeMode) => void }) {
  return (
    <ActionSheet {...sheet} testID="thread-reply-sheet" title={t('mobile.thread.replySheetTitle')}>
      <ActionRow testID="thread-action-reply" label={t('mobile.thread.replyAction')} icon={Reply} disabled={disabled} onPress={() => onCompose('reply')} />
      <ActionRow testID="thread-action-reply-all" label={t('mobile.thread.replyAllAction')} icon={ReplyAll} disabled={disabled} onPress={() => onCompose('replyAll')} />
      <ActionRow testID="thread-action-forward" label={t('mobile.thread.forwardAction')} icon={Forward} disabled={disabled} onPress={() => onCompose('forward')} />
    </ActionSheet>
  );
}

export function ThreadMoreSheet({ disabled, starred, onCategorize, onUnread, onStar, ...sheet }: SheetProps & {
  starred: boolean; onCategorize: () => void; onUnread: () => void; onStar: () => void;
}) {
  return (
    <ActionSheet {...sheet} testID="thread-more-sheet" title={t('mobile.thread.moreSheetTitle')}>
      <ActionRow testID="thread-action-recategorize" label={t('mail.recategorize.menuLabel')} icon={Tag} disabled={disabled} onPress={onCategorize} />
      <ActionRow testID="thread-action-unread" label={t('mail.toolbar.markUnread')} icon={Mail} disabled={disabled} onPress={onUnread} />
      <ActionRow testID="thread-action-star" label={t(starred ? 'mail.toolbar.unstar' : 'mail.toolbar.star')} icon={Star} disabled={disabled} onPress={onStar} />
    </ActionSheet>
  );
}

export function RecategorizeSheet({ disabled, remember, address, onRemember, onPick, ...sheet }: SheetProps & {
  remember: boolean; address: string; onRemember: (value: boolean) => void; onPick: (target: RecategorizeTarget) => void;
}) {
  const { colors } = useTheme();
  const label = t('mail.recategorize.remember', { address });
  return (
    <ActionSheet {...sheet} testID="recategorize-sheet" title={t('mail.recategorize.menuLabel')}>
      {TARGETS.map((target) => <ActionRow key={target} testID={`recategorize-${target}`} label={t(`mail.recategorize.${target}`)} disabled={disabled} onPress={() => onPick(target)} />)}
      <View style={styles.row}>
        <Text style={[typeScale.bodySmall, styles.label, { color: colors.textMuted }]}>{label}</Text>
        <M3Switch testID="recategorize-remember" disabled={disabled} value={remember} onValueChange={onRemember} accessibilityLabel={label} />
      </View>
    </ActionSheet>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: 'flex-end' },
  surface: { paddingHorizontal: space.sm },
  handle: { alignSelf: 'center', width: 32, height: 4, borderRadius: 2 },
  title: { paddingHorizontal: space.md, paddingVertical: space.sm },
  row: { minHeight: MIN_TOUCH_SIZE, flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.md, paddingVertical: space.xs, borderRadius: radius.control },
  label: { flex: 1 },
});
