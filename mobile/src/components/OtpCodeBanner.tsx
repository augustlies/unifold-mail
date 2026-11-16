/**
 * 归一（Unifold）安卓读信页验证码块（M9-T07b）。
 *
 * 验证码是手机上最需要「一眼看到、一下复制」的内容，所以它不塞在正文里，而是正文上方
 * 一整块强调色卡片：左边钥匙图标，中间标题 + 等宽大字验证码，右边复制图标；**整块**都是
 * 一个按钮，点哪里都复制，不用精确点到数字上。复制成功弹 Snackbar「验证码已复制」。
 *
 * 分类是 `otp` 但正文里没认出数字时，卡片仍显示，只是换成「可长按正文手动复制」的说明并
 * 关掉点击（`accessibilityState.disabled`），不给一个点了没反应的假按钮。验证码只进剪贴板，
 * 绝不写日志、不进错误消息（AGENTS.md 铁律 6）。
 */
import { useCallback } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { Copy, KeyRound } from 'lucide-react-native';

import { t } from '../i18n/mobileI18n';
import { useTheme } from '../theme/ThemeProvider';
import { RADIUS, space } from '../theme/tokens';
import { fontFamily, tabularNums, typeScale } from '../theme/typography';
import { showSnackbar } from './SnackbarHost';

/** 卡片最小高度：标题 + 验证码两行，稳过 48dp 触控线。 */
export const OTP_BANNER_MIN_HEIGHT = 72;

export interface OtpCodeBannerProps {
  /** 提取到的验证码；`null` 表示分类是验证码但没认出数字（只提示手动复制）。 */
  code: string | null;
  /** 来源（发件人或主题），读屏时补一句上下文。 */
  source?: string;
  testID?: string;
}

/** 验证码卡片：整块可点，点一下复制。 */
export function OtpCodeBanner({ code, source, testID = 'otp-code-banner' }: OtpCodeBannerProps) {
  const { colors } = useTheme();

  const copy = useCallback(async () => {
    if (!code) return;
    try {
      await Clipboard.setStringAsync(code);
      showSnackbar({ message: t('mobile.thread.otpCopied') });
    } catch {
      showSnackbar({ message: t('mobile.thread.copyFailed') });
    }
  }, [code]);

  const label = code ? t('mail.codes.copyCode', { code }) : t('mobile.thread.otpManual');
  const hint = [t('mobile.thread.otpHint'), source].filter(Boolean).join(' · ');

  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={hint}
      accessibilityState={{ disabled: !code }}
      onPress={code ? () => void copy() : undefined}
      style={({ pressed }) => [
        styles.card,
        { backgroundColor: colors.accentSoft, borderColor: colors.accent, opacity: pressed ? 0.8 : 1 },
      ]}
    >
      <View style={[styles.icon, { backgroundColor: colors.surface }]}>
        <KeyRound size={20} color={colors.accent} />
      </View>
      <View style={styles.text}>
        <Text style={[typeScale.labelMedium, { color: colors.accent }]}>{t('mobile.thread.otpTitle')}</Text>
        {code ? (
          <Text numberOfLines={1} style={[styles.code, { color: colors.accent }]}>
            {code}
          </Text>
        ) : (
          <Text style={[typeScale.bodySmall, { color: colors.textMuted }]}>{t('mobile.thread.otpManual')}</Text>
        )}
      </View>
      {code ? <Copy size={20} color={colors.accent} /> : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    minHeight: OTP_BANNER_MIN_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: RADIUS,
    borderWidth: 1,
  },
  icon: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  text: { flex: 1, gap: 2 },
  code: { fontFamily: fontFamily.mono, fontSize: 26, lineHeight: 32, fontWeight: '700', letterSpacing: 2, ...tabularNums },
});
