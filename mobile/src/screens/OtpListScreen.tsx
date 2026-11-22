import { useCallback } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import * as Clipboard from 'expo-clipboard';
import { ArrowLeft, Copy, KeyRound } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { UnifoldClient, VerificationCode } from '@unifold/shared';

import { useAuthStore } from '../auth/authStore';
import { showSnackbar } from '../components/SnackbarHost';
import { AddressText } from '../components/ui/AddressText';
import { t } from '../i18n/mobileI18n';
import { isPlausibleOtpCode, extractOtpCode } from '../security/otpCode';
import { useTheme } from '../theme/ThemeProvider';
import { MIN_TOUCH_SIZE, radius, space } from '../theme/tokens';
import { tabularNums, typeScale } from '../theme/typography';

export interface OtpListScreenProps {
  client?: UnifoldClient | null;
  onBack: () => void;
  onOpenThread: (threadId: string) => void;
}

function receivedAt(value: number): string {
  const date = new Date(value > 1e11 ? value : value * 1000);
  return Number.isNaN(date.getTime()) ? '' : new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(date);
}

/** 最近验证码列表：复制动作与邮件阅读入口分开，避免误触发导航。 */
export function OtpListScreen({ client: injected, onBack, onOpenThread }: OtpListScreenProps) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const storeClient = useAuthStore((state) => state.client);
  const client = injected === undefined ? storeClient : injected;
  const query = useQuery({
    queryKey: ['verification-codes', 1440, 30],
    queryFn: () => {
      if (!client) throw new Error('client unavailable');
      return client.listVerificationCodes({ withinMinutes: 1440, limit: 30 });
    },
    enabled: client !== null,
    staleTime: 30_000,
  });
  const codes: VerificationCode[] = ((query.data?.codes ?? []) as VerificationCode[]).filter((item: VerificationCode) => isPlausibleOtpCode(item.code) && extractOtpCode(item.code, item.subject) === item.code);
  const copy = useCallback(async (item: VerificationCode) => {
    try {
      await Clipboard.setStringAsync(item.code);
      showSnackbar({ message: t('mobile.search.otpCopied') });
    } catch {
      showSnackbar({ message: t('mail.codes.copyFailed') });
    }
  }, []);
  const renderItem = ({ item }: { item: VerificationCode }) => {
    const sender = item.from_name || item.from_address;
    return (
      <View testID={`otp-list-row-${item.message_id}`} style={[styles.row, { backgroundColor: colors.surface, borderColor: colors.rim }]}>
        <Pressable testID={`otp-open-${item.message_id}`} accessibilityRole="button" accessibilityLabel={t('mobile.search.openOtpEmail', { sender })} onPress={() => onOpenThread(item.thread_id)} style={styles.content}>
          <Text style={[typeScale.headlineSmall, tabularNums, { color: colors.accent }]}>{item.code}</Text>
          <Text numberOfLines={1} style={[typeScale.bodyMedium, { color: colors.text }]}>{sender}</Text>
          <AddressText address={item.from_address} style={[typeScale.bodySmall, { color: colors.textMuted }]} />
          <Text style={[typeScale.labelSmall, tabularNums, { color: colors.textFaint }]}>{receivedAt(item.received_at)}</Text>
        </Pressable>
        <Pressable testID={`otp-copy-${item.message_id}`} accessibilityRole="button" accessibilityLabel={t('mobile.search.copyOtp')} onPress={() => void copy(item)} style={({ pressed }) => [styles.copy, { opacity: pressed ? 0.65 : 1 }]}>
          <Copy size={18} color={colors.accent} />
        </Pressable>
      </View>
    );
  };
  return (
    <View testID="otp-list-screen" style={[styles.screen, { backgroundColor: colors.background }]}>
      <View style={[styles.appBar, { backgroundColor: colors.surface, borderBottomColor: colors.outline, paddingTop: insets.top + space.sm, paddingLeft: insets.left + space.md, paddingRight: insets.right + space.md }]}>
        <Pressable testID="otp-list-back" accessibilityRole="button" accessibilityLabel={t('mobile.thread.back')} onPress={onBack} style={styles.iconButton}><ArrowLeft size={20} color={colors.text} /></Pressable>
        <KeyRound size={20} color={colors.accent} />
        <Text accessibilityRole="header" style={[typeScale.titleLarge, styles.title, { color: colors.text }]}>{t('mobile.search.otpTitle')}</Text>
      </View>
      <FlatList
        testID="otp-list"
        data={codes}
        keyExtractor={(item) => item.message_id}
        renderItem={renderItem}
        refreshing={query.isRefetching}
        onRefresh={() => void query.refetch()}
        contentContainerStyle={[styles.list, codes.length === 0 && styles.emptyList, { paddingBottom: insets.bottom + space.xl }]}
        ListEmptyComponent={<Text style={[typeScale.bodyMedium, { color: colors.textMuted }]}>{query.isError ? t('mail.codes.loadFailed') : query.isPending ? t('mail.list.loading') : t('mobile.search.otpListEmpty')}</Text>}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  appBar: { minHeight: MIN_TOUCH_SIZE, flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingBottom: space.sm, borderBottomWidth: StyleSheet.hairlineWidth },
  iconButton: { width: MIN_TOUCH_SIZE, height: MIN_TOUCH_SIZE, alignItems: 'center', justifyContent: 'center', borderRadius: radius.pill },
  title: { flex: 1 },
  list: { paddingHorizontal: space.lg, paddingTop: space.md, gap: space.sm },
  emptyList: { flexGrow: 1, justifyContent: 'center', alignItems: 'center' },
  row: { minHeight: 104, flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: radius.card, paddingLeft: space.md, paddingRight: space.xs },
  content: { flex: 1, minHeight: MIN_TOUCH_SIZE, justifyContent: 'center', gap: space.xs },
  copy: { width: MIN_TOUCH_SIZE, height: MIN_TOUCH_SIZE, alignItems: 'center', justifyContent: 'center', borderRadius: radius.pill },
});
