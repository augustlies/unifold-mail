/**
 * 归一（Unifold）安卓审批卡片（M9-T09）：状态徽章、发件邮箱、完整收件人、主题、令牌与提交时间。
 * 批准两道闸：先展开全文勾选「我已阅读」（未读就点只展开、滚到勾选框并提示，不发请求），
 * 再经 M3 Dialog 二次确认；驳回同样二次确认。body_mismatch 或后端 409 内容不一致时永久禁批。
 *
 * M9-FIX2：二次确认只能由用户点「批准」触发（去掉 initialConfirm 旁路）；「内容不一致」只在
 * 详情顶部那条警告条出现一次，收起时用一句短说明代替；收件人地址逐条成块、不从中断行。
 */
import { useEffect, useState, type ReactNode } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';

import type { ApprovalListItem, ApprovalStatus, UnifoldClient } from '@unifold/shared';

import { t, type MobileTranslationKey } from '../i18n/mobileI18n';
import { useTheme } from '../theme/ThemeProvider';
import { MIN_TOUCH_SIZE, radius, shadows as shadowTokens, space, type ThemeColors } from '../theme/tokens';
import { fontFamily, typeScale } from '../theme/typography';
import { ApprovalDetailBody } from './ApprovalDetailBody';
import { ProviderAvatar } from './BrandMark';
import { formatMessageTime } from './MessageRow';
import { showSnackbar } from './SnackbarHost';
import { AppBadge, AppButton, AppCard, type AppBadgeVariant } from './ui/Primitives';

/** 审批决定：批准并发送 / 驳回。 */
export type ApprovalDecision = 'approve' | 'reject';

/** 状态 → 徽章配色：待确认赭黄、已发出鼠尾草、失败赭红、已驳回中性。 */
const STATUS_VARIANT: Record<ApprovalStatus, AppBadgeVariant> = {
  pending: 'warning', approved_sent: 'success', auto_sent: 'success', rejected: 'default', failed: 'destructive',
};

/** 状态 → 词典键（筛选芯片与徽章共用）。 */
const STATUS_LABEL: Record<ApprovalStatus, MobileTranslationKey> = {
  pending: 'approvals.status.pending', approved_sent: 'approvals.status.approved_sent', auto_sent: 'approvals.status.auto_sent',
  rejected: 'approvals.status.rejected', failed: 'approvals.status.failed',
};

/** 状态圆点色角色：与徽章文字同时出现，不只靠颜色区分。 */
const DOT_ROLE: Record<ApprovalStatus, keyof ThemeColors> = {
  pending: 'warningDot', approved_sent: 'successDot', auto_sent: 'successDot', rejected: 'textFaint', failed: 'destructive',
};

/**
 * 完整收件人（To + Cc + Bcc 全列，不折叠、不省略密送）。
 * 每个地址单独成块并禁止断行：1.3 倍字号下长地址要么整条换到下一行、要么尾部省略，
 * 绝不出现 `team@example` / `.test` 这种从中间断开的读法；省略时读屏念 accessibilityLabel 全址。
 */
function RecipientList({ item }: { item: ApprovalListItem }) {
  const { colors } = useTheme();
  const all = [...item.to, ...item.cc, ...item.bcc];
  if (all.length === 0) {
    return <Text style={[typeScale.labelSmall, { color: colors.text }]}>{t('approvals.card.noRecipients')}</Text>;
  }
  return (
    <View testID="approval-card-recipients" style={styles.recipientList}>
      {all.map((address) => (
        <Text
          key={address}
          selectable
          numberOfLines={1}
          ellipsizeMode="middle"
          accessibilityLabel={address}
          style={[styles.address, { color: colors.text }]}
        >
          {address}
        </Text>
      ))}
    </View>
  );
}

/** 一行「标签：值」，值可换行、可长按选中（邮箱地址要能复制）。 */
function MetaRow({ label, children }: { label: string; children: ReactNode }) {
  const { colors } = useTheme();
  return (
    <View style={styles.metaRow}>
      <Text style={[typeScale.labelSmall, { color: colors.textMuted }]}>{label}</Text>
      <Text selectable style={[typeScale.labelSmall, styles.metaValue, { color: colors.text }]}>{children}</Text>
    </View>
  );
}

export interface ApprovalItemCardProps {
  client: UnifoldClient;
  item: ApprovalListItem;
  /** 本卡正在进行的操作（按钮转圈 + 进度文案）。 */
  busy: ApprovalDecision | null;
  /** 任意审批单处理中时锁住全部按钮，防止重复提交。 */
  locked: boolean;
  /** 后端已回 409 `ERR_APPROVAL_BODY_MISMATCH`：该项永久禁批。 */
  mismatched: boolean;
  highlighted?: boolean;
  onDecide: (item: ApprovalListItem, decision: ApprovalDecision) => void;
  /** 展开全文后请父列表把本卡滚进视野（未读就点批准时用）。 */
  onReveal?: () => void;
  initialExpanded?: boolean;
}

/** 二次确认对话框（M3 Dialog）：批准显示发件人/收件人数/主题，驳回显示不可撤销。 */
function ConfirmDialog({ kind, item, onCancel, onConfirm }: {
  kind: ApprovalDecision; item: ApprovalListItem; onCancel: () => void; onConfirm: () => void;
}) {
  const { colors, scheme } = useTheme();
  const approve = kind === 'approve';
  const count = item.to.length + item.cc.length + item.bcc.length;
  const body = approve
    ? t('approvals.card.approveConfirmBody', {
      from: item.from_account.email_address, count, subject: item.subject || t('approvals.card.noSubject'),
    })
    : t('approvals.card.rejectConfirmBody');
  return (
    <Modal visible transparent animationType="fade" onRequestClose={onCancel} statusBarTranslucent>
      <View style={styles.dialogRoot}>
        <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.text, opacity: 0.45 }]} />
        <View testID="approval-confirm-dialog" accessibilityViewIsModal
          style={[styles.dialog, {
            backgroundColor: colors.popover, borderColor: colors.rim, boxShadow: shadowTokens[scheme].float,
          }]}>
          <Text accessibilityRole="header" style={[typeScale.titleMedium, { color: colors.text }]}>
            {approve ? t('approvals.card.approveConfirmTitle') : t('approvals.card.rejectConfirmTitle')}
          </Text>
          <Text style={[typeScale.bodyMedium, { color: colors.textMuted }]}>{body}</Text>
          <View style={styles.dialogActions}>
            <AppButton testID="approval-confirm-cancel" label={t('approvals.card.cancel')} variant="text" onPress={onCancel} />
            <AppButton testID="approval-confirm-ok" variant={approve ? 'filled' : 'destructive'} onPress={onConfirm}
              label={approve ? t('approvals.card.approveConfirm') : t('approvals.card.rejectConfirm')} />
          </View>
        </View>
      </View>
    </Modal>
  );
}

/** 审批卡：状态、发件人、完整收件人、令牌与全文闸门。 */
export function ApprovalItemCard({
  client, item, busy, locked, mismatched, highlighted = false, onDecide, onReveal,
  initialExpanded = false,
}: ApprovalItemCardProps) {
  const { colors } = useTheme();
  const [expanded, setExpanded] = useState(initialExpanded);
  // 只有展开全文、勾选已读且内容一致后点批准才发请求；驳回不受已读限制。
  const [ready, setReady] = useState(false);
  const [needRead, setNeedRead] = useState(false);
  const [focusRequest, setFocusRequest] = useState(0);
  // 详情接口判定 body_mismatch 也禁批（与后端 409 的 mismatched 同等对待）。
  const [bodyMismatch, setBodyMismatch] = useState(false);
  // 二次确认只能由用户点「批准 / 驳回」置位：没有任何 prop 能跳过已读闸门预先弹窗。
  const [confirm, setConfirm] = useState<ApprovalDecision | null>(null);
  const pending = item.status === 'pending';
  const blocked = mismatched || bodyMismatch;
  useEffect(() => { if (mismatched) setReady(false); }, [mismatched]);
  // 布局提交后再请父列表滚动，勾选框才不会落在屏幕外。
  useEffect(() => { if (focusRequest > 0) onReveal?.(); }, [focusRequest, onReveal]);
  const approve = () => {
    if (ready) return setConfirm('approve');
    setExpanded(true);
    setNeedRead(true);
    setFocusRequest((count) => count + 1);
    showSnackbar({ message: t('approvals.card.readFirst') });
  };

  // 内容不一致：展开时详情顶部已有醒目警告条，这里不再重复；收起时只留一句短说明。
  const hint = blocked ? (expanded ? null : t('approvals.card.mismatchShort'))
    : locked && busy === null ? t('approvals.card.busyReason')
      : needRead && !ready ? t('approvals.card.readFirst') : null;

  return (
    <AppCard testID={`approval-card-${item.id}`} raised={item.status === 'pending'}
      style={highlighted ? { borderColor: colors.accent, borderWidth: 2 } : undefined}>
      <View style={styles.row}>
        <View style={[styles.dot, { backgroundColor: colors[DOT_ROLE[item.status]] }]} />
        <AppBadge testID="approval-status" label={t(STATUS_LABEL[item.status])} variant={STATUS_VARIANT[item.status]} />
        <Text style={[typeScale.labelSmall, styles.time, { color: colors.textFaint }]}>{formatMessageTime(item.created_at)}</Text>
      </View>
      <Text style={[typeScale.titleMedium, { color: colors.text }]}>{item.subject || t('approvals.card.noSubject')}</Text>

      <View style={styles.row}>
        <ProviderAvatar email={item.from_account.email_address} size={24} />
        <View style={styles.fromText}>
          {item.from_account.display_name ? (
            <Text style={[typeScale.bodyMedium, { color: colors.text }]}>{item.from_account.display_name}</Text>
          ) : null}
          <Text selectable numberOfLines={1} ellipsizeMode="middle" accessibilityLabel={item.from_account.email_address}
            style={[styles.address, { color: colors.textMuted }]}>{item.from_account.email_address}</Text>
        </View>
      </View>

      <View style={styles.metaRow}>
        <Text style={[typeScale.labelSmall, { color: colors.textMuted }]}>{t('approvals.card.recipients')}</Text>
        <RecipientList item={item} />
      </View>
      <MetaRow label={t('approvals.card.token')}>
        {item.token_name} <Text style={[styles.address, { color: colors.textMuted }]}>{`${item.token_prefix}…`}</Text>
      </MetaRow>
      <MetaRow label={t('approvals.card.createdAt')}>{formatMessageTime(item.created_at)}</MetaRow>

      {item.status === 'auto_sent' ? (
        <Text style={[typeScale.bodySmall, { color: colors.textMuted }]}>{t('approvals.card.autoSent', { prefix: item.token_prefix })}</Text>
      ) : item.status === 'failed' && item.error_message ? (
        <Text testID="approval-error" style={[typeScale.bodySmall, styles.failure, { backgroundColor: colors.destructiveSoft, color: colors.destructive }]}>
          {t('approvals.card.failureReason', { message: item.error_message })}
        </Text>
      ) : null}

      {pending ? (
        <>
          <View style={styles.actions}>
            <AppButton testID="approval-expand" variant="text"
              label={expanded ? t('approvals.card.collapse') : t('approvals.card.expand')}
              onPress={() => setExpanded((value) => !value)} />
            <View style={styles.spacer} />
            <AppButton testID="approval-reject" variant="outlined" pill loading={busy === 'reject'} disabled={locked}
              label={busy === 'reject' ? t('approvals.card.rejecting') : t('approvals.card.reject')}
              onPress={() => setConfirm('reject')} />
            <AppButton testID="approval-approve" pill loading={busy === 'approve'} disabled={locked || blocked}
              label={busy === 'approve' ? t('approvals.card.approving') : t('approvals.card.approve')}
              onPress={approve} />
          </View>
          {hint ? (
            <Text testID="approval-hint" accessibilityLiveRegion="polite"
              style={[typeScale.bodySmall, { color: blocked ? colors.destructive : colors.textMuted }]}>
              {hint}
            </Text>
          ) : null}
        </>
      ) : null}

      {expanded && pending ? (
        <ApprovalDetailBody client={client} approvalId={item.id} onReadChange={setReady}
          onMismatchChange={setBodyMismatch} focusRequest={focusRequest} serverMismatch={mismatched} />
      ) : (
        <Pressable testID={`approval-preview-${item.id}`} disabled={!pending} onPress={pending ? () => setExpanded(true) : undefined}
          accessibilityRole={pending ? 'button' : undefined} accessibilityLabel={pending ? t('approvals.card.expand') : undefined}
          style={[styles.preview, { backgroundColor: colors.surfaceVariant }]}>
          <Text numberOfLines={3} style={[typeScale.bodySmall, { color: colors.textMuted }]}>
            {item.body_preview || t('approvals.card.noBody')}
          </Text>
        </Pressable>
      )}

      {confirm ? (
        <ConfirmDialog kind={confirm} item={item} onCancel={() => setConfirm(null)}
          onConfirm={() => { setConfirm(null); onDecide(item, confirm); }} />
      ) : null}
    </AppCard>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  dot: { width: 8, height: 8, borderRadius: 4 },
  time: { flex: 1, textAlign: 'right' },
  fromText: { flex: 1, gap: 2 },
  address: { fontFamily: fontFamily.mono, fontSize: 12, lineHeight: 18 },
  metaRow: { flexDirection: 'row', gap: space.xs },
  metaValue: { flexShrink: 1 },
  recipientList: { flex: 1, gap: 2 },
  failure: { padding: space.sm, borderRadius: radius.control },
  actions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm, marginTop: space.xs },
  spacer: { flex: 1 },
  preview: { minHeight: MIN_TOUCH_SIZE, justifyContent: 'center', paddingHorizontal: space.md, paddingVertical: space.sm, borderRadius: radius.control },
  dialogRoot: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: space.xl },
  dialog: { width: '100%', maxWidth: 420, gap: space.md, padding: space.xl, borderRadius: radius.card, borderWidth: 1 },
  dialogActions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: space.sm },
});
