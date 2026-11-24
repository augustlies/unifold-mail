/**
 * 归一（Unifold）安卓「近期验证码」横条（M9-T06）。
 *
 * 找刚收到的验证码是手机上最高频的刚需，所以它直接摆在搜索页首屏：横向一排小卡片，
 * 每张卡片等宽大字显示验证码、下面一行是来源发件人，点一下调 `expo-clipboard` 复制并弹
 * Snackbar「验证码已复制」，不用进原信、不用长按选中。
 *
 * 数据只走 `client.listVerificationCodes({ withinMinutes: 30, limit: 5 })`（后端不连 IMAP，
 * 只查本地候选 + 已缓存正文），30 秒内走缓存；加载 / 失败 / 空三态都有占位，不闪不跳。
 *
 * M9-FX5：服务端 `/api/v1/verification-codes` 由 `otpcode.Judge` 判码（必须命中关键词近邻，没有全文
 * 兜底）；这里再按形状复核（`isPlausibleOtpCode`：4–8 位、非全同、非顺序数字）挡住异常值。
 * 卡片 ≥64dp 高、整卡可点，读屏念「复制验证码 123456」并补一句来源；验证码只进剪贴板，
 * 绝不写日志、不进测试输出。
 */
import { useCallback } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import * as Clipboard from 'expo-clipboard';
import { KeyRound } from 'lucide-react-native';

import type { UnifoldClient, VerificationCode } from '@unifold/shared';

import { t } from '../i18n/mobileI18n';
import { extractOtpCode, isPlausibleOtpCode } from '../security/otpCode';
import { useTheme } from '../theme/ThemeProvider';
import { space } from '../theme/tokens';
import { m3Shape } from '../theme/m3Tokens';
import { fontFamily, tabularNums, typeScale } from '../theme/typography';
import { showSnackbar } from './SnackbarHost';

/** 只看最近 30 分钟的验证码，最多 5 条（M9-T06 卡片要求）。 */
export const OTP_WINDOW_MINUTES = 30;
export const OTP_LIMIT = 5;
/** 卡片最小高度：验证码一行 + 发件人一行 + 上下内边距，稳过 48dp 触控线。 */
const CARD_MIN_HEIGHT = 64;
const CARD_MIN_WIDTH = 112;

export interface OtpQuickStripProps {
  /** 登录状态机里的客户端；`null` 表示未就绪（不查询、显示空态）。 */
  client: UnifoldClient | null;
}

/** 近期验证码横条：标题行 + 横向卡片，点卡复制。 */
export function OtpQuickStrip({ client }: OtpQuickStripProps) {
  const { colors, m3Colors } = useTheme();
  const query = useQuery({
    queryKey: ['verification-codes', OTP_WINDOW_MINUTES, OTP_LIMIT],
    queryFn: () => {
      if (!client) throw new Error('client unavailable');
      return client.listVerificationCodes({ withinMinutes: OTP_WINDOW_MINUTES, limit: OTP_LIMIT });
    },
    enabled: client !== null,
    staleTime: 30_000,
  });
  // 服务端结果缺正文，故以主题和返回码做上下文复核；必须严格提取出同一码才展示。
  const codes = (query.data?.codes ?? []).filter((item) => (
    isPlausibleOtpCode(item.code) && extractOtpCode(item.code, item.subject) === item.code
  ));

  const copy = useCallback(async (item: VerificationCode) => {
    try {
      await Clipboard.setStringAsync(item.code);
      showSnackbar({ message: t('mobile.search.otpCopied') });
    } catch {
      showSnackbar({ message: t('mail.codes.copyFailed') });
    }
  }, []);

  return (
    <View testID="otp-quick-strip" style={styles.root}>
      <View style={styles.head}>
        <KeyRound size={16} color={colors.accent} />
        <Text style={[typeScale.labelLarge, styles.headTitle, { color: colors.text }]}>{t('mobile.search.otpTitle')}</Text>
        <Text style={[typeScale.bodySmall, { color: colors.textFaint }]}>{t('mobile.search.otpWindow')}</Text>
      </View>
      {query.isPending ? (
        <View style={styles.state}>
          <ActivityIndicator size="small" color={colors.accent} />
        </View>
      ) : query.isError ? (
        <Text style={[typeScale.bodySmall, styles.stateText, { color: colors.textMuted }]}>{t('mail.codes.loadFailed')}</Text>
      ) : codes.length === 0 ? (
        <Text style={[typeScale.bodySmall, styles.stateText, { color: colors.textMuted }]}>{t('mobile.search.otpEmpty')}</Text>
      ) : (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>
          {codes.map((item) => {
            const sender = item.from_name || item.from_address;
            return (
              <Pressable
                key={item.message_id}
                testID={`otp-code-${item.message_id}`}
                onPress={() => void copy(item)}
                accessibilityRole="button"
                accessibilityLabel={t('mail.codes.copyCode', { code: item.code })}
                accessibilityHint={t('mail.codes.from', { name: sender })}
                style={({ pressed }) => [
                  styles.card,
                  { backgroundColor: m3Colors.primaryContainer, opacity: pressed ? 0.85 : 1 },
                ]}
              >
                <Text numberOfLines={1} style={[styles.code, { color: m3Colors.onPrimaryContainer }]}>
                  {item.code}
                </Text>
                <Text numberOfLines={1} style={[typeScale.bodySmall, { color: m3Colors.onPrimaryContainer }]}>
                  {sender}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: space.sm },
  head: { flexDirection: 'row', alignItems: 'center', gap: space.xs, paddingHorizontal: space.lg },
  headTitle: { flexShrink: 1 },
  state: { minHeight: CARD_MIN_HEIGHT, alignItems: 'center', justifyContent: 'center' },
  stateText: { minHeight: CARD_MIN_HEIGHT, paddingHorizontal: space.lg, textAlignVertical: 'center' },
  row: { gap: space.sm, paddingHorizontal: space.lg },
  card: {
    minHeight: CARD_MIN_HEIGHT,
    minWidth: CARD_MIN_WIDTH,
    justifyContent: 'center',
    gap: 2,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: m3Shape.cornerFull,
  },
  code: { fontFamily: fontFamily.mono, fontSize: 22, lineHeight: 28, fontWeight: '700', letterSpacing: 1.5, ...tabularNums },
});
