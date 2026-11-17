/**
 * 归一（Unifold）安卓发件身份选择底部面板（M9-T08）。
 *
 * 写信只能从「能发信的邮箱」发出：`receive_only` 的只收不发账号在这里被过滤掉，
 * 列表项是服务商头像 + 邮箱地址（有显示名时补一行小字）。回复/转发时由写信页默认
 * 选中原信所在的收信邮箱；它只收不发时回退到第一个可发信邮箱并提示。
 * Material 3 底部面板：点遮罩或系统返回键收起，每行 ≥48dp。
 */
import { Check } from 'lucide-react-native';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { Account } from '@unifold/shared';

import { t } from '../i18n/mobileI18n';
import { useTheme } from '../theme/ThemeProvider';
import { MIN_TOUCH_SIZE, radius, shadows as shadowTokens, space } from '../theme/tokens';
import { typeScale } from '../theme/typography';
import { ProviderAvatar } from './BrandMark';

/** 只保留能发信的邮箱：`receive_only` 为真（后端布尔，旧数据里的 1 也按真处理）的剔除。 */
export function sendableAccounts(accounts: Account[]): Account[] {
  return accounts.filter((account) => !account.receive_only);
}

export interface SenderIdentityPickerProps {
  visible: boolean;
  /** 全部邮箱（本组件自己过滤只收不发的）。 */
  accounts: Account[];
  selectedId: string | null;
  onSelect: (account: Account) => void;
  onClose: () => void;
}

export function SenderIdentityPicker({ visible, accounts, selectedId, onSelect, onClose }: SenderIdentityPickerProps) {
  const { colors, scheme } = useTheme();
  const insets = useSafeAreaInsets();
  const sendable = sendableAccounts(accounts);
  return (
    <Modal visible={visible} transparent animationType="slide" statusBarTranslucent onRequestClose={onClose}>
      <View style={styles.root}>
        <Pressable
          testID="sender-sheet-scrim"
          accessibilityRole="button"
          accessibilityLabel={t('compose.close')}
          onPress={onClose}
          style={[StyleSheet.absoluteFill, styles.scrim, { backgroundColor: colors.text }]}
        />
        <View
          testID="sender-sheet"
          style={[styles.sheet, {
            backgroundColor: colors.glassBg, borderColor: colors.glassBorder,
            boxShadow: shadowTokens[scheme].float, paddingBottom: insets.bottom + space.md,
          }]}
        >
          <View style={[styles.handle, { backgroundColor: colors.outline }]} />
          <Text accessibilityRole="header" style={[typeScale.titleMedium, styles.title, { color: colors.text }]}>
            {t('mobile.compose.senderSheetTitle')}
          </Text>
          <ScrollView keyboardShouldPersistTaps="handled">
            {sendable.map((account) => {
              const selected = account.id === selectedId;
              return (
                <Pressable
                  key={account.id}
                  testID={`sender-option-${account.id}`}
                  accessibilityRole="button"
                  accessibilityLabel={account.email_address}
                  accessibilityState={{ selected }}
                  onPress={() => onSelect(account)}
                  style={({ pressed }) => [
                    styles.row,
                    { backgroundColor: selected ? colors.accentSoft : pressed ? colors.surfaceVariant : 'transparent' },
                  ]}
                >
                  <ProviderAvatar email={account.email_address} size={28} />
                  <View style={styles.rowText}>
                    <Text numberOfLines={1} style={[typeScale.bodyLarge, { color: selected ? colors.accent : colors.text }]}>
                      {account.email_address}
                    </Text>
                    {account.display_name ? (
                      <Text numberOfLines={1} style={[typeScale.labelSmall, { color: colors.textFaint }]}>
                        {account.display_name}
                      </Text>
                    ) : null}
                  </View>
                  {selected ? <Check size={20} color={colors.accent} /> : null}
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: 'flex-end' },
  scrim: { opacity: 0.4 },
  sheet: { borderTopLeftRadius: radius.slab, borderTopRightRadius: radius.slab, borderTopWidth: 1, paddingTop: space.sm, maxHeight: '70%' },
  handle: { alignSelf: 'center', width: 32, height: 4, borderRadius: 2, marginBottom: space.sm },
  title: { paddingHorizontal: space.lg, paddingBottom: space.xs },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: MIN_TOUCH_SIZE, paddingHorizontal: space.lg, paddingVertical: space.xs },
  rowText: { flex: 1, gap: 2 },
});
