/** 归一（Unifold）安卓「创建 AI 令牌」表单（M9-T10）：名称 → 三档权限 → 邮箱范围 → 过期时间 → 发信确认策略，校验通过
 * 后把 `CreateAgentTokenInput` 交给父组件调 `createAgentToken`。选「允许发信」时默认开启「AI 发信需人工确认」；关闭属于
 * 高风险设置，先弹 M3 二次确认，再要求填写 1–500 的每日上限（免确认直发没有上限等于关掉超额拦截）。 */
import { useEffect, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { Check, X } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { Account, AgentPermissionLevel, CreateAgentTokenInput } from '@unifold/shared';

import { t, type MobileTranslationKey } from '../i18n/mobileI18n';
import { useTheme } from '../theme/ThemeProvider';
import { MIN_TOUCH_SIZE, radius, shadows as shadowTokens, space } from '../theme/tokens';
import { typeScale } from '../theme/typography';
import { AppButton, AppInput, FilterChip, switchPaint } from './ui/Primitives';

/** 免确认直发时的每日上限默认封数与最大封数（与 Web 端、后端默认值一致）。 */
export const DEFAULT_DAILY_SEND_LIMIT = 20;
export const MAX_DAILY_SEND_LIMIT = 500;
const DAY_MS = 24 * 60 * 60 * 1000;

/** 三档权限、过期预设（0 = 永不过期）与邮箱范围两选一。 */
type Choice = { labelKey: MobileTranslationKey; hintKey: MobileTranslationKey };
const PERMISSIONS: (Choice & { value: AgentPermissionLevel })[] = [
  { value: 'read', labelKey: 'tokens.permission.read', hintKey: 'tokens.create.readHint' },
  { value: 'organize', labelKey: 'tokens.permission.organize', hintKey: 'tokens.create.organizeHint' },
  { value: 'send', labelKey: 'tokens.permission.send', hintKey: 'tokens.create.sendHint' }];
const EXPIRY: { days: number; labelKey: MobileTranslationKey }[] = [
  { days: 7, labelKey: 'tokens.create.expiry7' }, { days: 30, labelKey: 'tokens.create.expiry30' },
  { days: 90, labelKey: 'tokens.create.expiry90' }, { days: 0, labelKey: 'tokens.create.expiryNever' }];
const SCOPES: (Choice & { all: boolean })[] = [
  { all: true, labelKey: 'tokens.create.scopeAll', hintKey: 'tokens.create.scopeAllHint' },
  { all: false, labelKey: 'tokens.create.scopeSelected', hintKey: 'tokens.create.scopeSelectedHint' }];

/** 解析每日上限封数：必须是 1–500 的整数（0、负数、空、小数、非数字一律 null）。 */
export function parseDailySendLimit(raw: string): number | null {
  const text = raw.trim();
  const limit = Number(text);
  return /^\d+$/.test(text) && limit >= 1 && limit <= MAX_DAILY_SEND_LIMIT ? limit : null;
}

/** 单选行：权限档位与邮箱范围共用，整行 ≥48dp，选中同时改描边、底色与读数状态。 */
function ChoiceRow({ label, hint, selected, onPress, testID }: {
  label: string; hint: string; selected: boolean; onPress: () => void; testID: string;
}) {
  const { colors } = useTheme();
  return (
    <Pressable testID={testID} accessibilityRole="radio" accessibilityLabel={label} accessibilityHint={hint}
      accessibilityState={{ checked: selected }} onPress={onPress} style={({ pressed }) => [styles.choice,
        { borderColor: selected ? colors.accent : colors.outline, backgroundColor: selected ? colors.accentSoft : colors.surface,
          opacity: pressed ? 0.85 : 1 }]}>
      <View style={[styles.radio, { borderColor: selected ? colors.accent : colors.inputBorder }]}>
        {selected ? <View style={[styles.radioDot, { backgroundColor: colors.accent }]} /> : null}
      </View>
      <View style={styles.choiceText}>
        <Text style={[typeScale.bodyLarge, { color: colors.text }]}>{label}</Text>
        <Text style={[typeScale.bodySmall, { color: colors.textMuted }]}>{hint}</Text></View>
    </Pressable>
  );
}

/** 指定邮箱勾选行：方形勾选框 + 等宽地址，整行 ≥48dp。 */
function AccountRow({ label, checked, onPress, testID }: {
  label: string; checked: boolean; onPress: () => void; testID: string;
}) {
  const { colors } = useTheme();
  return (
    <Pressable testID={testID} accessibilityRole="checkbox" accessibilityLabel={label} accessibilityState={{ checked }}
      onPress={onPress} style={({ pressed }) => [styles.accountRow, { backgroundColor: pressed ? colors.surfaceVariant : 'transparent' }]}>
      <View style={[styles.checkbox, { borderColor: checked ? colors.accent : colors.inputBorder, backgroundColor: checked ? colors.accent : 'transparent' }]}>
        {checked ? <Check size={14} color={colors.onAccent} /> : null}</View>
      <Text numberOfLines={1} style={[typeScale.bodyMedium, styles.accountLabel, { color: colors.text }]}>{label}</Text>
    </Pressable>
  );
}

export interface CreateTokenModalProps {
  /** 打开全屏表单（关闭时什么都不渲染）与当前用户的邮箱（加载失败时只保留「全部邮箱」）。 */
  open: boolean;
  accounts: Account[];
  /** 提交中（禁用按钮防重复提交）与提交失败的后端错误文案（保留已填内容供重试）。 */
  submitting?: boolean;
  submitError?: string | null;
  onClose: () => void;
  /** 校验通过后回调完整请求体，由父组件调用 createAgentToken 并接收一次性明文。 */
  onSubmit: (values: CreateAgentTokenInput) => void;
}
interface FormErrors { name?: string; permission?: string; accounts?: string; dailyLimit?: string; }

/** 「创建 AI 令牌」全屏表单：校验通过后把请求体交给 onSubmit，由父组件接收一次性明文。 */
export function CreateTokenModal({ open, accounts, submitting = false, submitError, onClose, onSubmit }: CreateTokenModalProps) {
  const { colors, reduceMotion, scheme } = useTheme();
  const insets = useSafeAreaInsets();
  const paint = switchPaint(colors);
  const [name, setName] = useState('');
  const [permission, setPermission] = useState<AgentPermissionLevel | null>(null);
  const [allAccounts, setAllAccounts] = useState(true);
  const [selected, setSelected] = useState<string[]>([]);
  const [expiryDays, setExpiryDays] = useState(30);
  const [requireApproval, setRequireApproval] = useState(true);
  const [dailyLimit, setDailyLimit] = useState(String(DEFAULT_DAILY_SEND_LIMIT));
  const [confirmDisable, setConfirmDisable] = useState(false);
  const [errors, setErrors] = useState<FormErrors>({});

  // 每次重新打开都从干净的表单开始，避免上次填了一半的内容被误提交。
  useEffect(() => {
    if (!open) return;
    setName(''); setPermission(null); setAllAccounts(true); setSelected([]); setExpiryDays(30);
    setRequireApproval(true); setDailyLimit(String(DEFAULT_DAILY_SEND_LIMIT)); setConfirmDisable(false); setErrors({});
  }, [open]);
  if (!open) return null;

  function validate(): FormErrors {
    const next: FormErrors = {};
    if (!name.trim()) next.name = t('tokens.create.errorName');
    if (!permission) next.permission = t('tokens.create.errorPermission');
    if (!allAccounts && selected.length === 0) next.accounts = t('tokens.create.errorAccounts');
    if (permission === 'send' && !requireApproval && parseDailySendLimit(dailyLimit) === null) next.dailyLimit = t('tokens.create.errorDailyLimit');
    return next;
  }

  function submit() {
    const found = validate();
    setErrors(found);
    if (Object.keys(found).length > 0 || !permission) return;
    const limit = parseDailySendLimit(dailyLimit);
    onSubmit({
      name: name.trim(), permission_level: permission, allowed_account_ids: allAccounts ? ['*'] : selected,
      require_send_approval: requireApproval,
      // 人工确认档位不需要上限，交给后端默认值。
      daily_send_limit: !requireApproval && limit !== null ? limit : undefined,
      expires_at: expiryDays > 0 ? Date.now() + expiryDays * DAY_MS : 0,
    });
  }

  const errorText = (message?: string) => (message ? <Text style={[typeScale.bodySmall, { color: colors.destructive }]}>{message}</Text> : null);
  const toggleAccount = (id: string) => setSelected((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]));

  return (
    <Modal visible animationType={reduceMotion ? 'none' : 'slide'} statusBarTranslucent onRequestClose={onClose}>
      <View testID="create-token-modal" style={[styles.screen, { backgroundColor: colors.background, paddingTop: insets.top }]}>
        <View style={[styles.appBar, { backgroundColor: colors.surface, borderBottomColor: colors.outline,
          paddingLeft: insets.left + space.xs, paddingRight: insets.right + space.md }]}>
          <Pressable testID="create-token-close" accessibilityRole="button" accessibilityLabel={t('tokens.create.close')} onPress={onClose} style={styles.iconButton}>
            <X size={22} color={colors.text} />
          </Pressable>
          <View style={styles.appBarText}>
            <Text accessibilityRole="header" style={[typeScale.titleLarge, { color: colors.text }]}>{t('tokens.create.title')}</Text>
            <Text style={[typeScale.bodySmall, { color: colors.textMuted }]}>{t('tokens.create.subtitle')}</Text>
          </View>
        </View>

        <ScrollView contentContainerStyle={styles.form} keyboardShouldPersistTaps="handled">
          <AppInput testID="create-token-name" label={t('tokens.create.name')} placeholder={t('tokens.create.namePlaceholder')} value={name} onChangeText={setName} error={errors.name} autoCapitalize="none" maxLength={64} />

          <View style={styles.section}>
            <Text style={[typeScale.titleSmall, { color: colors.text }]}>{t('tokens.create.permission')}</Text>
            {PERMISSIONS.map(({ value, labelKey, hintKey }) => (
              <ChoiceRow key={value} testID={`permission-${value}`} label={t(labelKey)} hint={t(hintKey)} selected={permission === value} onPress={() => setPermission(value)} />
            ))}
            {errorText(errors.permission)}
          </View>

          <View style={styles.section}>
            <Text style={[typeScale.titleSmall, { color: colors.text }]}>{t('tokens.create.scope')}</Text>
            {SCOPES.map(({ all, labelKey, hintKey }) => (
              <ChoiceRow key={labelKey} testID={all ? 'scope-all' : 'scope-selected'} label={t(labelKey)} hint={t(hintKey)} selected={allAccounts === all} onPress={() => setAllAccounts(all)} />
            ))}
            {!allAccounts ? (accounts.length > 0 ? (
              <View style={[styles.accountBox, { borderColor: colors.outline, backgroundColor: colors.surface }]}>
                {accounts.map((account) => (
                  <AccountRow key={account.id} testID={`account-${account.id}`} label={account.email_address} checked={selected.includes(account.id)} onPress={() => toggleAccount(account.id)} />
                ))}
              </View>
            ) : <Text style={[typeScale.bodySmall, { color: colors.textMuted }]}>{t('tokens.create.noAccounts')}</Text>) : null}
            {errorText(errors.accounts)}
          </View>

          <View style={styles.section}>
            <Text style={[typeScale.titleSmall, { color: colors.text }]}>{t('tokens.create.expiry')}</Text>
            <View style={styles.chipRow}>
              {EXPIRY.map(({ days, labelKey }) => (
                <FilterChip key={days} testID={`expiry-${days}`} label={t(labelKey)} selected={expiryDays === days} onPress={() => setExpiryDays(days)} />
              ))}
            </View>
          </View>

          <View style={[styles.approvalBox, { borderColor: colors.outline, backgroundColor: colors.surface }]}>
            <Text style={[typeScale.titleSmall, { color: colors.text }]}>{t('tokens.sendApproval.legend')}</Text>
            {permission === 'send' ? (
              <>
                <View style={styles.switchRow}>
                  <View style={styles.switchText}>
                    <Text style={[typeScale.bodyLarge, { color: colors.text }]}>{t('tokens.sendApproval.require')}</Text>
                    <Text style={[typeScale.bodySmall, { color: colors.textMuted }]}>{t('tokens.sendApproval.requireHint')}</Text>
                  </View>
                  <Switch testID="send-approval-switch" value={requireApproval} accessibilityLabel={t('tokens.sendApproval.require')}
                    onValueChange={(next) => (next ? setRequireApproval(true) : setConfirmDisable(true))}
                    trackColor={{ false: paint.trackOff, true: paint.trackOn }} thumbColor={requireApproval ? paint.thumbOn : paint.thumbOff} />
                </View>
                {!requireApproval ? (
                  <>
                    <Text style={[typeScale.bodySmall, styles.warning, { color: colors.warning, backgroundColor: colors.warningSoft }]}>{t('tokens.sendApproval.noApprovalWarning')}</Text>
                    <AppInput testID="daily-limit" label={t('tokens.sendApproval.dailyLimitLabel')} value={dailyLimit} onChangeText={setDailyLimit}
                      keyboardType="number-pad" maxLength={3} error={errors.dailyLimit} hint={t('tokens.sendApproval.dailyLimitHint', { count: parseDailySendLimit(dailyLimit) ?? 0 })} />
                  </>
                ) : null}
              </>
            ) : <Text style={[typeScale.bodySmall, { color: colors.textMuted }]}>{t('tokens.sendApproval.notEditable')}</Text>}
          </View>
          {submitError ? <Text accessibilityLiveRegion="polite" style={[typeScale.bodySmall, { color: colors.destructive }]}>{submitError}</Text> : null}
        </ScrollView>

        <View style={[styles.footer, { backgroundColor: colors.surface, borderTopColor: colors.outline,
          paddingBottom: insets.bottom + space.md, paddingLeft: insets.left + space.md, paddingRight: insets.right + space.md }]}>
          <AppButton label={t('tokens.create.cancel')} variant="text" onPress={onClose} disabled={submitting} />
          <AppButton testID="create-token-submit" label={submitting ? t('tokens.create.submitting') : t('tokens.create.submit')} onPress={submit} loading={submitting} />
        </View>

        {confirmDisable ? (
          <Modal visible transparent animationType="fade" statusBarTranslucent onRequestClose={() => setConfirmDisable(false)}>
            <View style={styles.dialogRoot}>
              <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.text, opacity: 0.45 }]} />
              <View testID="disable-approval-dialog" accessibilityViewIsModal style={[styles.dialog, {
                backgroundColor: colors.popover, borderColor: colors.rim, boxShadow: shadowTokens[scheme].float,
              }]}>
                <Text accessibilityRole="header" style={[typeScale.titleMedium, { color: colors.text }]}>{t('tokens.sendApproval.legend')}</Text>
                <Text style={[typeScale.bodyMedium, { color: colors.textMuted }]}>{t('tokens.sendApproval.disableConfirm')}</Text>
                <View style={styles.dialogActions}>
                  <AppButton testID="disable-approval-cancel" label={t('tokens.create.cancel')} variant="text" onPress={() => setConfirmDisable(false)} />
                  <AppButton testID="disable-approval-confirm" label={t('mobile.gateway.disableApprovalConfirm')} variant="destructive" onPress={() => { setRequireApproval(false); setConfirmDisable(false); }} />
                </View>
              </View>
            </View>
          </Modal>
        ) : null}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  appBar: { flexDirection: 'row', alignItems: 'flex-start', gap: space.xs, paddingTop: space.sm, paddingBottom: space.md, borderBottomWidth: 1 },
  appBarText: { flex: 1, gap: space.xs, paddingTop: space.sm },
  iconButton: { width: MIN_TOUCH_SIZE, height: MIN_TOUCH_SIZE, alignItems: 'center', justifyContent: 'center', borderRadius: MIN_TOUCH_SIZE / 2 },
  form: { padding: space.md, gap: space.lg, paddingBottom: space.xl }, section: { gap: space.sm },
  choice: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm, minHeight: MIN_TOUCH_SIZE, padding: space.md, borderRadius: radius.control, borderWidth: 1 },
  choiceText: { flex: 1, gap: 2 },
  radio: { width: 20, height: 20, borderRadius: 10, borderWidth: 2, alignItems: 'center', justifyContent: 'center', marginTop: 2 },
  radioDot: { width: 10, height: 10, borderRadius: 5 },
  accountBox: { borderRadius: radius.control, borderWidth: 1, paddingHorizontal: space.sm },
  accountRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: MIN_TOUCH_SIZE, paddingHorizontal: space.xs, borderRadius: radius.control },
  accountLabel: { flex: 1 }, checkbox: { width: 20, height: 20, borderRadius: 4, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  approvalBox: { gap: space.sm, padding: space.md, borderRadius: radius.control, borderWidth: 1 },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: MIN_TOUCH_SIZE },
  switchText: { flex: 1, gap: 2 }, warning: { padding: space.sm, borderRadius: radius.control, overflow: 'hidden' },
  footer: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: space.sm, borderTopWidth: 1, paddingTop: space.md },
  dialogRoot: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: space.xl },
  dialog: { width: '100%', maxWidth: 420, gap: space.md, padding: space.xl, borderRadius: radius.control, borderWidth: 1 }, dialogActions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: space.sm },
});
