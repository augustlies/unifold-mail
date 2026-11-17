/**
 * 归一（Unifold）安卓「添加邮箱」第 3 步（M9-FIX2 从 `AddAccountScreen` 抽出）：按当前语言展示
 * 授权码获取步骤、填授权码、测试连接并看诊断。测试结果只对「同一套连接参数」有效：主机 / 端口 /
 * 加密方式 / 用户名 / 只收不发 / 授权码任一改动，`probeFresh` 立刻变 false，必须重测才能保存。
 */
import { StyleSheet, Text, View } from 'react-native';
import { ShieldAlert, ShieldCheck } from 'lucide-react-native';

import type { ProbeResult } from '@unifold/shared';

import { t } from '../i18n/mobileI18n';
import { useTheme } from '../theme/ThemeProvider';
import { space } from '../theme/tokens';
import { typeScale } from '../theme/typography';
import { AppCard, AppInput } from './ui/Primitives';

export interface AddAccountStep3Props {
  /** 授权码获取步骤（已按当前界面语言挑好中英文）。 */
  guide: { title: string; steps: string[] } | null;
  credential: string;
  onChangeCredential: (value: string) => void;
  /** 最近一次测试结果；`null` 表示还没测过。 */
  probe: ProbeResult | null;
  /** 测试结果是否对应当前这套连接参数：改动后为 false，需要重测。 */
  probeFresh: boolean;
  /** 失败诊断（已按当前语言挑好）。 */
  diagnosis: string;
  /** 发信服务器那一行的状态文案。 */
  smtpState: string;
}

/** 第 3 步：授权码 + 测试连接。 */
export function AddAccountStep3({
  guide, credential, onChangeCredential, probe, probeFresh, diagnosis, smtpState,
}: AddAccountStep3Props) {
  const { colors } = useTheme();
  const shown = probe && probeFresh ? probe : null;
  return (
    <View style={styles.section}>
      <AppCard style={[styles.section, { borderColor: colors.warning, backgroundColor: colors.warningSoft }]}>
        <Text style={[typeScale.bodyMedium, { color: colors.warning }]}>{guide?.title || t('accounts.wizard.guideFallbackTitle')}</Text>
        {(guide?.steps ?? []).map((item, index) => (
          <Text key={item} style={[typeScale.bodySmall, { color: colors.text }]}>{`${index + 1}. ${item}`}</Text>
        ))}
        <Text style={[typeScale.bodySmall, { color: colors.textMuted }]}>{t('mobile.accounts.wizard.guideHint')}</Text>
      </AppCard>
      <AppInput testID="add-account-credential" label={t('accounts.credential.label')} value={credential}
        secureTextEntry onChangeText={onChangeCredential} autoCapitalize="none" autoComplete="new-password"
        placeholder={t('accounts.credential.placeholder')} hint={t('accounts.credential.hint')} />
      {shown ? (
        <AppCard testID="add-account-probe"
          style={[styles.section, { borderColor: shown.ok ? colors.success : colors.destructive, backgroundColor: shown.ok ? colors.successSoft : colors.destructiveSoft }]}>
          <View style={styles.probeHead}>
            {shown.ok ? <ShieldCheck size={18} color={colors.success} /> : <ShieldAlert size={18} color={colors.destructive} />}
            <Text style={[typeScale.bodyMedium, { color: shown.ok ? colors.success : colors.destructive }]}>
              {shown.ok ? t('accounts.probe.ok') : t('accounts.probe.failed')}
            </Text>
          </View>
          <Text style={[typeScale.bodySmall, { color: colors.text }]}>
            {t('accounts.probe.summary', {
              imap: shown.imap_ok ? t('accounts.probe.imapOk') : t('accounts.probe.imapFailed'), smtp: smtpState,
            })}
            {shown.send_imap_id ? t('accounts.probe.imapIdSent') : ''}
          </Text>
          {diagnosis || shown.detail ? (
            <Text style={[typeScale.bodySmall, { color: colors.textMuted }]}>
              {`${t('mobile.accounts.wizard.diagnosis')}：${diagnosis || shown.detail}`}
            </Text>
          ) : null}
        </AppCard>
      ) : null}
      {shown ? null : (
        <Text testID="add-account-save-hint" accessibilityLiveRegion="polite" style={[typeScale.bodySmall, { color: colors.textMuted }]}>
          {probe ? t('mobile.accounts.wizard.retest') : t('mobile.accounts.wizard.testFirst')}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: space.sm },
  probeHead: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
});
