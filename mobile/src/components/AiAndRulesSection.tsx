/**
 * 归一（Unifold）安卓「AI 与发件人规则」概览分区（M9-T15）。
 *
 * 两组（分类 / 翻译）各展示当前使用的配置与可切换的配置列表；今日调用量与每日上限
 * 直接取 `AISettings.used_today` / `daily_limit`（后端已不限制，0 显示「不限」）。
 * 下面列出已保存的发件人规则，可逐条删除；规则优先于 AI 分类。所有切换 / 删除都
 * invalidate 对应查询，失败只提示、不改本地假状态。
 */
import { useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import type { AIGroupName, SenderRule, UnifoldClient } from '@unifold/shared';

import { t, type MobileTranslationKey } from '../i18n/mobileI18n';
import { useTheme } from '../theme/ThemeProvider';
import { MIN_TOUCH_SIZE, radius, space } from '../theme/tokens';
import { typeScale } from '../theme/typography';
import { showSnackbar } from './SnackbarHost';
import { AppButton, FilterChip } from './ui/Primitives';

const TARGET_KEYS: Record<SenderRule['target'], MobileTranslationKey> = {
  important: 'mail.recategorize.important',
  promo: 'mail.recategorize.promo',
  billing: 'mail.recategorize.billing',
  otp: 'mail.recategorize.otp',
  other: 'mail.recategorize.other',
  junk: 'mail.recategorize.junk',
};

/** 单组配置：当前使用中的配置 + 可一键切换的配置芯片。 */
function AiGroupCard({ group, title, client }: { group: AIGroupName; title: string; client: UnifoldClient | null }) {
  const { colors } = useTheme();
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ['ai-profiles', group],
    queryFn: () => (client ? client.listAIProfiles(group) : Promise.reject(new Error('client unavailable'))),
    enabled: client !== null,
  });
  const activate = useMutation({
    mutationFn: (id: string) => (client ? client.activateAIProfile(id) : Promise.reject(new Error('client unavailable'))),
    onSuccess: (list) => {
      const name = list.profiles.find((profile) => profile.id === list.active_id)?.name ?? '';
      showSnackbar({ message: t('mobile.settings.ai.activated', { name }) });
      void queryClient.invalidateQueries({ queryKey: ['ai-profiles', group] });
      void queryClient.invalidateQueries({ queryKey: ['ai-settings'] });
    },
    onError: () => showSnackbar({ message: t('mobile.settings.ai.activateFailed') }),
  });
  const active = query.data?.profiles.find((profile) => profile.id === query.data?.active_id);
  return (
    <View testID={`ai-group-${group}`} style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.outline }]}>
      <View style={styles.rowBetween}>
        <Text style={[typeScale.bodyLarge, { color: colors.text }]}>{title}</Text>
        <Text style={[typeScale.labelSmall, { color: active ? colors.success : colors.textMuted }]}>
          {active ? t('mobile.settings.ai.active') : t('mobile.settings.ai.notConfigured')}
        </Text>
      </View>
      <Text style={[typeScale.bodySmall, { color: colors.textMuted }]}>
        {active ? `${active.name} · ${active.model || active.provider}` : t('mobile.settings.ai.notConfigured')}
      </Text>
      {query.isPending ? <ActivityIndicator size="small" color={colors.accent} /> : null}
      {query.data && query.data.profiles.length > 0 ? (
        <View style={styles.chips}>
          {query.data.profiles.map((profile) => (
            <FilterChip key={profile.id} testID={`ai-profile-${group}-${profile.id}`}
              label={`${profile.name} · ${profile.model || profile.provider}`}
              selected={profile.id === query.data?.active_id}
              disabled={activate.isPending}
              onPress={() => activate.mutate(profile.id)} />
          ))}
        </View>
      ) : null}
    </View>
  );
}

export interface AiAndRulesSectionProps {
  client: UnifoldClient | null;
}

/** AI 用量 / 配置切换 + 发件人规则列表。 */
export function AiAndRulesSection({ client }: AiAndRulesSectionProps) {
  const { colors } = useTheme();
  const queryClient = useQueryClient();
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const settings = useQuery({
    queryKey: ['ai-settings'],
    queryFn: () => (client ? client.getAISettings() : Promise.reject(new Error('client unavailable'))),
    enabled: client !== null,
  });
  const rules = useQuery({
    queryKey: ['sender-rules'],
    queryFn: () => (client ? client.listSenderRules() : Promise.reject(new Error('client unavailable'))),
    enabled: client !== null,
  });
  const remove = useMutation({
    mutationFn: (id: string) => (client ? client.deleteSenderRule(id) : Promise.reject(new Error('client unavailable'))),
    onSuccess: () => {
      setPendingDelete(null);
      showSnackbar({ message: t('mobile.settings.ai.ruleDeleted') });
      void queryClient.invalidateQueries({ queryKey: ['sender-rules'] });
    },
    onError: () => showSnackbar({ message: t('mobile.settings.ai.ruleDeleteFailed') }),
  });

  return (
    <View testID="ai-and-rules-section" style={styles.section}>
      <Text accessibilityRole="header" style={[typeScale.titleMedium, { color: colors.text }]}>{t('ai.settings.title')}</Text>
      {settings.isPending ? <ActivityIndicator color={colors.accent} /> : settings.data ? (
        <Text style={[typeScale.bodySmall, { color: colors.textMuted }]}>
          {t('mobile.settings.ai.usage', {
            used: settings.data.used_today,
            limit: settings.data.daily_limit > 0 ? settings.data.daily_limit : t('mobile.settings.ai.unlimited'),
          })}
        </Text>
      ) : (
        <View style={styles.inline}>
          <Text style={[typeScale.bodySmall, { color: colors.destructive }]}>{t('mobile.settings.ai.loadFailed')}</Text>
          <AppButton testID="ai-settings-retry" variant="text" label={t('mobile.settings.ai.retry')} onPress={() => void settings.refetch()} />
        </View>
      )}
      <AiGroupCard group="classify" title={t('mobile.settings.ai.classify')} client={client} />
      <AiGroupCard group="translate" title={t('mobile.settings.ai.translate')} client={client} />

      <Text accessibilityRole="header" style={[typeScale.titleSmall, { color: colors.text }]}>{t('mobile.settings.ai.rulesTitle')}</Text>
      <Text style={[typeScale.bodySmall, { color: colors.textMuted }]}>{t('mobile.settings.ai.rulesIntro')}</Text>
      {rules.isPending ? <ActivityIndicator color={colors.accent} /> : rules.isError ? (
        <View style={styles.inline}>
          <Text style={[typeScale.bodySmall, { color: colors.destructive }]}>{t('mobile.settings.ai.loadFailed')}</Text>
          <AppButton testID="sender-rules-retry" variant="text" label={t('mobile.settings.ai.retry')} onPress={() => void rules.refetch()} />
        </View>
      ) : rules.data && rules.data.length > 0 ? (
        <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.outline }]}>
          {rules.data.map((rule) => (
            <View key={rule.id} testID={`sender-rule-${rule.id}`} style={[styles.ruleRow, { borderColor: colors.outline }]}>
              <View style={styles.ruleText}>
                <Text numberOfLines={1} style={[typeScale.bodyMedium, { color: colors.text }]}>{rule.from_address}</Text>
                <Text style={[typeScale.bodySmall, { color: colors.textMuted }]}>{t(TARGET_KEYS[rule.target])}</Text>
              </View>
              {pendingDelete === rule.id ? (
                <View style={styles.inline}>
                  <Text style={[typeScale.bodySmall, { color: colors.textMuted }]}>{t('mobile.settings.ai.ruleDeleteConfirm')}</Text>
                  <AppButton testID={`sender-rule-cancel-${rule.id}`} variant="text" label={t('mobile.settings.ai.ruleDeleteCancel')} disabled={remove.isPending} onPress={() => setPendingDelete(null)} />
                  <AppButton testID={`sender-rule-confirm-${rule.id}`} variant="destructive" loading={remove.isPending} label={t('mobile.settings.ai.ruleDelete')} onPress={() => remove.mutate(rule.id)} />
                </View>
              ) : (
                <AppButton testID={`sender-rule-delete-${rule.id}`} variant="text" label={t('mobile.settings.ai.ruleDelete')} onPress={() => setPendingDelete(rule.id)} />
              )}
            </View>
          ))}
        </View>
      ) : (
        <Text style={[typeScale.bodySmall, { color: colors.textMuted }]}>{t('mobile.settings.ai.rulesEmpty')}</Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: space.md },
  card: { gap: space.sm, borderRadius: radius.card, borderWidth: 1, padding: space.md },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  inline: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'flex-end', gap: space.xs },
  ruleRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: MIN_TOUCH_SIZE, borderTopWidth: StyleSheet.hairlineWidth, paddingVertical: space.xs },
  ruleText: { flex: 1, gap: 2 },
});
