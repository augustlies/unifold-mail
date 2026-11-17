/**
 * 归一（Unifold）安卓审批单全文（M9-T09）。展开审批卡时按 id 拉 `getApproval`，把「将要发出的
 * 那一封」原样摊开：To/Cc/Bcc 逐条列出（密送绝不折叠），HTML 正文走 `SafeEmailWebView` 消毒渲染
 * 并挂可展开的纯文本对照，只有纯文本时等宽全文不截断。「我已阅读将要发出的全文」是整行 ≥48dp
 * 勾选项，勾选且内容一致才允许批准；收起或拉取失败清零。`body_mismatch` 为真时赭红高危警示并禁批。
 *
 * M9-FIX2：「内容不一致」只在这一处（详情顶部）出现一条醒目警告条，卡片顶部与勾选框旁不再重复；
 * 收件人地址逐条成块、禁止从中间断行。M9-FIX3：地址统一走 `AddressText`（单行 + 中间省略 +
 * 读屏全址），长地址不会再被父级硬裁成「…all-hands@example」这种哑截断。M9-FIX3b：收件人地址
 * 行不再传 `selectable`（安卓 TextView 可选中时不画省略号，省略号会失效）。
 */
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import {
  AccessibilityInfo, ActivityIndicator, findNodeHandle, Pressable, StyleSheet, Text, View,
} from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { Check, ChevronDown, ChevronUp, ShieldAlert } from 'lucide-react-native';

import { UnifoldApiError, type ApprovalDetail, type UnifoldClient } from '@unifold/shared';

import { t } from '../i18n/mobileI18n';
import { useTheme } from '../theme/ThemeProvider';
import { MIN_TOUCH_SIZE, radius, space } from '../theme/tokens';
import { fontFamily, typeScale } from '../theme/typography';
import { SafeEmailWebView } from './SafeEmailWebView';
import { AddressText } from './ui/AddressText';
import { AppButton } from './ui/Primitives';

export interface ApprovalDetailBodyProps {
  /** 缺省用登录状态机里的客户端（测试与预览可注入）。 */
  client: UnifoldClient;
  approvalId: string;
  /** 「已读完全文且内容一致」时为 true；未勾选、加载中、出错或内容不一致时为 false。 */
  onReadChange: (ready: boolean) => void;
  /** 详情接口回报 `body_mismatch` 变化时通知父卡（为 true 时父卡永久禁批）。 */
  onMismatchChange?: (mismatch: boolean) => void;
  /** 每次递增都把勾选框交给读屏（父卡在未读完就点批准时用）；0 表示不请求。 */
  focusRequest?: number;
  /** 父卡已收到后端 409 `ERR_APPROVAL_BODY_MISMATCH`：与详情自报的 body_mismatch 同等对待。 */
  serverMismatch?: boolean;
}

/** 把加载失败映射成文案：401 是会话过期，其余按「全文加载失败」处理。 */
function describeLoadError(error: unknown): string {
  if (!(error instanceof UnifoldApiError)) return t('errors.network');
  return error.status === 401 ? t('errors.invalidCredentials') : t('approvals.card.loadFailed');
}

/** 收件人三组：To / Cc / Bcc 各段逐条列出，密送永远单独成段、不合并进收件人。 */
function RecipientGroups({ detail }: { detail: ApprovalDetail }) {
  const { colors } = useTheme();
  const groups = [
    { key: 'to', label: t('compose.to'), list: detail.to },
    { key: 'cc', label: t('compose.cc'), list: detail.cc },
    { key: 'bcc', label: t('compose.bcc'), list: detail.bcc },
  ].filter((group) => group.list.length > 0);
  return (
    <View style={styles.groups}>
      {groups.map((group) => (
        <View key={group.key} testID={`approval-recipients-${group.key}`} style={styles.group}>
          <Text style={[typeScale.labelMedium, styles.groupLabel, { color: colors.textMuted }]}>{group.label}</Text>
          <View style={styles.groupList}>
            {group.list.map((address) => (
              <AddressText key={address} address={address} style={[styles.address, { color: colors.text }]} />
            ))}
          </View>
        </View>
      ))}
    </View>
  );
}

/** 审批单全文：勾选已读 + 收件人 + 正文（HTML 沙箱 / 纯文本等宽）。 */
export function ApprovalDetailBody({
  client, approvalId, onReadChange, onMismatchChange, focusRequest = 0, serverMismatch = false,
}: ApprovalDetailBodyProps) {
  const { colors } = useTheme();
  const [checked, setChecked] = useState(false);
  const [showPlain, setShowPlain] = useState(false);
  const boxRef = useRef<ComponentRef<typeof Pressable>>(null);
  const detail = useQuery({
    queryKey: ['approvals', 'detail', approvalId],
    queryFn: () => client.getApproval(approvalId),
    staleTime: 10_000,
  });
  const data = detail.data;
  const mismatch = (data?.body_mismatch ?? false) || serverMismatch;
  // 首次加载失败或后台刷新失败（data 仍在但 isError 为真）都不算可批准。
  const ready = checked && data !== undefined && !mismatch && !detail.isError;

  // 出错后撤销勾选：重试成功也要重新确认已读。
  useEffect(() => {
    if (detail.isError) setChecked(false);
  }, [detail.isError]);

  useEffect(() => {
    onReadChange(ready);
  }, [ready, onReadChange]);

  useEffect(() => {
    onMismatchChange?.(mismatch);
  }, [mismatch, onMismatchChange]);

  // 收起全文（卸载）时撤销「已读」，再次批准必须重新展开阅读。
  useEffect(() => () => onReadChange(false), [onReadChange]);

  // 父卡请求聚焦：正文到位后把勾选框交给读屏（TalkBack 从这一行开始念）。
  useEffect(() => {
    const node = focusRequest > 0 && data && boxRef.current ? findNodeHandle(boxRef.current) : null;
    if (node && typeof AccessibilityInfo.setAccessibilityFocus === 'function') AccessibilityInfo.setAccessibilityFocus(node);
  }, [focusRequest, data]);

  if (detail.isPending) {
    return (
      <View testID="approval-detail-loading" style={styles.loading}>
        <ActivityIndicator color={colors.accent} />
        <Text style={[typeScale.bodySmall, { color: colors.textMuted }]}>{t('approvals.banner.loadingBody')}</Text>
      </View>
    );
  }
  if (detail.isError || !data) {
    return (
      <View testID="approval-detail-error" style={[styles.errorBox, { backgroundColor: colors.destructiveSoft, borderColor: colors.destructive }]}>
        <Text style={[typeScale.bodySmall, { color: colors.destructive }]}>{describeLoadError(detail.error)}</Text>
        <AppButton label={t('approvals.card.retry')} variant="outlined" onPress={() => void detail.refetch()} />
      </View>
    );
  }

  return (
    <View testID="approval-detail-body" style={styles.root}>
      {mismatch ? (
        <View
          testID="approval-body-mismatch"
          accessibilityRole="alert"
          style={[styles.alert, { backgroundColor: colors.destructiveSoft, borderColor: colors.destructive }]}
        >
          <ShieldAlert size={18} strokeWidth={1.75} color={colors.destructive} />
          <Text style={[typeScale.labelLarge, styles.alertText, { color: colors.destructive }]}>{t('approvals.card.mismatch')}</Text>
        </View>
      ) : null}

      <Pressable
        ref={boxRef}
        testID="approval-read-confirm"
        accessibilityRole="checkbox"
        accessibilityState={{ checked }}
        accessibilityLabel={t('approvals.card.readConfirm')}
        onPress={() => setChecked((value) => !value)}
        style={[styles.readRow, {
          borderColor: checked ? colors.accent : colors.inputBorder,
          backgroundColor: checked ? colors.accentSoft : colors.reading,
        }]}
      >
        <View style={[styles.checkBox, {
          borderColor: checked ? colors.accent : colors.inputBorder,
          backgroundColor: checked ? colors.accent : 'transparent',
        }]}>
          {checked ? <Check size={16} strokeWidth={3} color={colors.onAccent} /> : null}
        </View>
        <Text style={[typeScale.bodyMedium, styles.readText, { color: colors.text }]}>{t('approvals.card.readConfirm')}</Text>
      </Pressable>

      <Text style={[typeScale.labelMedium, { color: colors.textMuted }]}>{t('approvals.card.fullText')}</Text>
      <RecipientGroups detail={data} />
      {data.bcc.length > 0 ? (
        <Text style={[typeScale.bodySmall, { color: colors.textFaint }]}>{t('approvals.card.bccNotice')}</Text>
      ) : null}

      {data.display_body === 'html' ? (
        <>
          <SafeEmailWebView html={data.body_html} title={t('approvals.card.bodyFrameTitle')} testID="approval-body-html" />
          <Pressable
            testID="approval-plain-toggle"
            accessibilityRole="button"
            accessibilityState={{ expanded: showPlain }}
            onPress={() => setShowPlain((value) => !value)}
            style={styles.plainToggle}
          >
            <Text style={[typeScale.labelLarge, { color: colors.accent }]}>{t('approvals.card.plainTextVersion')}</Text>
            {showPlain ? <ChevronUp size={18} color={colors.accent} /> : <ChevronDown size={18} color={colors.accent} />}
          </Pressable>
          {showPlain ? (
            <Text testID="approval-body-text" selectable style={[styles.mono, { backgroundColor: colors.reading, borderColor: colors.rim, color: colors.text }]}>
              {data.body_text || t('approvals.card.noBody')}
            </Text>
          ) : null}
        </>
      ) : (
        <Text testID="approval-body-text" selectable style={[styles.mono, { backgroundColor: colors.reading, borderColor: colors.rim, color: colors.text }]}>
          {data.body_text || t('approvals.card.noBody')}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: space.sm },
  loading: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingVertical: space.md },
  errorBox: { gap: space.sm, padding: space.md, borderRadius: radius.control, borderWidth: 1 },
  readRow: { minHeight: MIN_TOUCH_SIZE, flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.md, paddingVertical: space.sm, borderRadius: radius.control, borderWidth: 1 },
  checkBox: { width: 24, height: 24, borderRadius: 4, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  readText: { flex: 1 },
  alert: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm, padding: space.md, borderRadius: radius.control, borderWidth: 1 },
  alertText: { flex: 1 },
  groups: { gap: space.sm },
  group: { flexDirection: 'row', gap: space.sm },
  groupLabel: { width: 44, paddingTop: 2 },
  groupList: { flex: 1, gap: 2 },
  address: { fontFamily: fontFamily.mono, fontSize: 13, lineHeight: 20 },
  plainToggle: { minHeight: MIN_TOUCH_SIZE, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm },
  mono: { fontFamily: fontFamily.mono, fontSize: 13, lineHeight: 20, padding: space.md, borderRadius: radius.row, borderWidth: 1 },
});
