/**
 * 归一（Unifold）安卓审计日志单条卡片（M9-T12）。
 *
 * 一张卡说清「谁、什么时候、做了什么、有没有被拦下」：执行者徽章（人类 / AI 令牌 / 系统）、
 * `tabular-nums` 等宽时间、动作中文描述 + 等宽原始 `action`、从已脱敏 `detail_json` 里取出的
 * 令牌名与 `token_prefix`；`denied: true` 时挂赭红「已拦截」徽章。点「展开详情」显示执行者 ID、
 * 目标、IP 与格式化后的参数摘要（等宽字体，超过 1200 字截断），展开状态经 `accessibilityState`
 * 报给 TalkBack。
 */
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { ChevronDown, ChevronRight } from 'lucide-react-native';

import type { AuditLogEntry } from '@unifold/shared';

import { t, type MobileTranslationKey } from '../i18n/mobileI18n';
import { useTheme } from '../theme/ThemeProvider';
import { MIN_TOUCH_SIZE, RADIUS, space } from '../theme/tokens';
import { fontFamily, tabularNums, typeScale } from '../theme/typography';
import { AppBadge, AppCard, type AppBadgeVariant } from './ui/Primitives';

/** 展开后参数摘要最多显示的字符数（与网页端一致）。 */
export const AUDIT_DETAIL_MAX_CHARS = 1200;

/** 已知动作 → 词典键；词典里没有的动作直接显示原始 `action`。 */
const ACTION_LABELS: Record<string, MobileTranslationKey> = {
  'auth.login': 'audit.action.authLogin', 'auth.login.totp': 'audit.action.authLoginTotp', 'auth.login.failed': 'audit.action.authLoginFailed',
  'auth.logout': 'audit.action.authLogout', 'auth.totp.enabled': 'audit.action.authTotpEnabled', 'auth.totp.disabled': 'audit.action.authTotpDisabled',
  'auth.totp.failed': 'audit.action.authTotpFailed', 'agent_token.created': 'audit.action.agentTokenCreated', 'agent_token.updated': 'audit.action.agentTokenUpdated',
  'agent_token.revoked': 'audit.action.agentTokenRevoked', 'approval.approve': 'audit.action.approvalApprove', 'approval.reject': 'audit.action.approvalReject',
  'approval.approve_failed': 'audit.action.approvalApproveFailed', 'account.created': 'audit.action.accountCreated', 'account.updated': 'audit.action.accountUpdated',
  'account.deleted': 'audit.action.accountDeleted', 'account.sync_requested': 'audit.action.accountSyncRequested', list_accounts: 'audit.action.listAccounts',
  search_emails: 'audit.action.searchEmails', read_email_thread: 'audit.action.readEmailThread', organize_emails: 'audit.action.organizeEmails',
  send_email: 'audit.action.sendEmail', create_draft: 'audit.action.createDraft', list_pending_approvals: 'audit.action.listPendingApprovals',
  'tools/list': 'audit.action.toolsList', 'tools/call': 'audit.action.toolsCall',
};

/** 执行者类型 → 徽章配色：人类中性、AI 令牌赭黄（机器动作最该被看见）、系统鼠尾草。 */
const ACTOR_VARIANT: Record<string, AppBadgeVariant> = { user: 'default', agent_token: 'warning', system: 'success' };
const ACTOR_LABEL: Record<string, MobileTranslationKey> = {
  user: 'audit.actorHuman', agent_token: 'audit.actorAgent', system: 'audit.actorSystem' };

/** 执行者徽章文案：类型 + 名字（后端给不出名字时只显示类型）。 */
function actorText(entry: AuditLogEntry): string {
  const label = ACTOR_LABEL[entry.actor_type];
  const base = label ? t(label) : entry.actor_type;
  const name = entry.actor_name?.trim();
  return name ? `${base} · ${name}` : base;
}

/** 时间戳 → 本地年月日时分（等宽数字对齐，不显示毫秒）。 */
function formatTime(ms: number): string {
  return new Date(ms).toLocaleString(undefined, {
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
}

interface DetailView { formatted: string; denied: boolean; tokenName: string; tokenPrefix: string; }

/** 解析脱敏后的 `detail_json`：格式化文本、`denied` 标记、令牌名与前缀（只读，不猜）。 */
function readDetail(raw: string): DetailView {
  const empty: DetailView = { formatted: '{}', denied: false, tokenName: '', tokenPrefix: '' };
  if (!raw) return empty;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ...empty, formatted: raw };
  }
  if (typeof parsed !== 'object' || parsed === null) return { ...empty, formatted: JSON.stringify(parsed, null, 2) };
  const record = parsed as Record<string, unknown>;
  const pick = (key: string): string => (typeof record[key] === 'string' ? (record[key] as string) : '');
  return {
    formatted: JSON.stringify(record, null, 2),
    denied: record.denied === true,
    tokenName: pick('token_name') || pick('name'),
    tokenPrefix: pick('token_prefix'),
  };
}

/** 详情里的一行元信息：左侧弱化标签 + 右侧值（ID、IP 用等宽字体）。 */
function MetaRow({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  const { colors } = useTheme();
  return (
    <View style={styles.metaRow}>
      <Text style={[typeScale.labelSmall, styles.metaLabel, { color: colors.textFaint }]}>{label}</Text>
      <Text selectable style={[typeScale.bodySmall, styles.metaValue, mono && styles.mono, { color: colors.text }]}>
        {value || '—'}
      </Text>
    </View>
  );
}

/** 单条审计记录卡片：点按展开 / 收起参数摘要（`defaultOpen` 供预览与深链直接展开）。 */
export function AuditLogCard({ entry, defaultOpen = false }: { entry: AuditLogEntry; defaultOpen?: boolean }) {
  const { colors } = useTheme();
  const [open, setOpen] = useState(defaultOpen);
  const detail = readDetail(entry.detail_json);
  const truncated = detail.formatted.length > AUDIT_DETAIL_MAX_CHARS;
  const shown = truncated ? `${detail.formatted.slice(0, AUDIT_DETAIL_MAX_CHARS)}…` : detail.formatted;
  const actionKey = ACTION_LABELS[entry.action];
  const actionLabel = actionKey ? t(actionKey) : entry.action;
  const toggleLabel = open ? t('audit.row.collapseDetail') : t('audit.row.expandDetail');

  return (
    <AppCard testID={`audit-card-${entry.id}`}>
      <View style={styles.head}>
        <AppBadge testID={`audit-actor-${entry.id}`} variant={ACTOR_VARIANT[entry.actor_type] ?? 'default'} label={actorText(entry)} />
        <Text style={[typeScale.bodySmall, tabularNums, { color: colors.textMuted }]}>{formatTime(entry.created_at)}</Text>
      </View>

      <View style={styles.actionRow}>
        <Text style={[typeScale.titleMedium, { color: colors.text }]}>{actionLabel}</Text>
        {actionKey ? (
          <Text style={[typeScale.bodySmall, styles.mono, { color: colors.textFaint }]}>{entry.action}</Text>
        ) : null}
        {detail.denied ? <AppBadge testID={`audit-denied-${entry.id}`} variant="destructive" label={t('audit.denied')} /> : null}
      </View>

      {detail.tokenName || detail.tokenPrefix ? (
        <Text style={[typeScale.bodySmall, { color: colors.textMuted }]}>
          {t('mobile.audit.tokenName')}
          {detail.tokenName ? ` · ${detail.tokenName}` : ''}
          {detail.tokenPrefix ? (
            <Text style={styles.mono}>{` · ${detail.tokenPrefix}…`}</Text>
          ) : null}
        </Text>
      ) : null}

      <Pressable
        testID={`audit-toggle-${entry.id}`}
        onPress={() => setOpen((value) => !value)}
        accessibilityRole="button"
        accessibilityLabel={toggleLabel}
        accessibilityState={{ expanded: open }}
        style={({ pressed }) => [styles.toggle, { opacity: pressed ? 0.6 : 1 }]}
      >
        {open ? <ChevronDown size={16} color={colors.accent} /> : <ChevronRight size={16} color={colors.accent} />}
        <Text style={[typeScale.labelLarge, { color: colors.accent }]}>{open ? t('audit.hideDetails') : t('audit.details')}</Text>
      </Pressable>

      {open ? (
        <View testID={`audit-detail-${entry.id}`} style={[styles.detail, { backgroundColor: colors.surfaceVariant, borderColor: colors.outline }]}>
          <MetaRow label={t('audit.actorId')} value={entry.actor_id} mono />
          <MetaRow label={t('audit.row.target')} value={[entry.target_type, entry.target_id].filter(Boolean).join(' · ')} />
          <MetaRow label={t('audit.row.ip')} value={entry.ip_address} mono />
          <Text style={[typeScale.labelSmall, { color: colors.textFaint }]}>{t('mobile.audit.detailTitle')}</Text>
          <Text selectable style={[typeScale.bodySmall, styles.mono, styles.json, { color: colors.textMuted }]}>{shown}</Text>
          {truncated ? (
            <Text style={[typeScale.bodySmall, { color: colors.warning }]}>
              {t('mobile.audit.detailTruncated', { count: AUDIT_DETAIL_MAX_CHARS })}
            </Text>
          ) : null}
        </View>
      ) : null}
    </AppCard>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm, flexWrap: 'wrap' },
  actionRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: space.sm },
  mono: { fontFamily: fontFamily.mono },
  toggle: { flexDirection: 'row', alignItems: 'center', gap: space.xs, minHeight: MIN_TOUCH_SIZE, alignSelf: 'flex-start', paddingRight: space.md },
  detail: { gap: space.xs, borderWidth: 1, borderRadius: RADIUS, padding: space.md },
  metaRow: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  metaLabel: { width: 88, flexShrink: 0 },
  metaValue: { flex: 1 },
  json: { paddingTop: space.xs },
});
