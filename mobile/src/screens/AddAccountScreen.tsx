/**
 * 归一（Unifold）安卓「添加邮箱」三步向导（M9-T11）：邮箱 → 服务器 → 授权码。
 * 第 1 步 `autodiscover` 三级自动发现 + `listOAuth2Providers`；一键授权走 Chrome Custom Tabs
 * （`WebBrowser.openAuthSessionAsync`），回调深链 `unifold://oauth2/callback?oauth2=…` 与关闭标签页后的
 * `listAccounts` 对账都会刷新列表。第 2 步核对 IMAP/SMTP 主机、端口、加密方式、只收不发与同步天数。
 * 第 3 步按当前语言展示授权码获取步骤，`testConnection` 给中英文诊断后 `createAccount` 加密保存；
 * 安卓系统返回键逐级回退（第 3 步 → 第 2 步 → 第 1 步 → 退出），不会一按就丢掉已填内容。
 */
import { useCallback, useEffect, useState } from 'react';
import { BackHandler, Linking, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import * as WebBrowser from 'expo-web-browser';
import { ChevronLeft, ShieldAlert, ShieldCheck, X } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { UnifoldApiError, type Account, type ConnectionRequest, type DiscoveryConfig, type OAuth2Provider, type ProbeResult, type UnifoldClient } from '@unifold/shared';

import { useAuthStore } from '../auth/authStore';
import { showSnackbar } from '../components/SnackbarHost';
import { AppButton, AppCard, AppInput, FilterChip, switchPaint } from '../components/ui/Primitives';
import { currentMobileLocale, t, type MobileTranslationKey } from '../i18n/mobileI18n';
import { useTheme } from '../theme/ThemeProvider';
import { MIN_TOUCH_SIZE, RADIUS, space } from '../theme/tokens';
import { fontFamily, tabularNums, typeScale } from '../theme/typography';

/** OAuth2 回调深链：后端把结果落在网页端，这里只取 `oauth2=success|error|errorState` 标记。 */
const OAUTH_REDIRECT = 'unifold://oauth2/callback';
const GOOGLE_DOMAINS = new Set(['gmail.com', 'googlemail.com']);
const MICROSOFT_DOMAINS = new Set(['outlook.com', 'hotmail.com', 'live.com', 'msn.com']);
const STEP_KEYS: MobileTranslationKey[] = ['accounts.wizard.stepEmail', 'accounts.wizard.stepServer', 'accounts.wizard.stepTest'];
const SYNC_CHOICES: { days: number; labelKey: MobileTranslationKey }[] = [
  { days: 30, labelKey: 'accounts.syncChoice.days30' }, { days: 90, labelKey: 'accounts.syncChoice.days90' },
  { days: 365, labelKey: 'accounts.syncChoice.year1' }, { days: 0, labelKey: 'accounts.syncChoice.all' }];
const SECURITY_CHOICES: { value: Security; labelKey: MobileTranslationKey }[] = [
  { value: 'tls', labelKey: 'accounts.security.tls' }, { value: 'starttls', labelKey: 'accounts.security.starttls' }, { value: 'none', labelKey: 'accounts.security.none' }];
type Security = 'tls' | 'starttls' | 'none';
type Step = 1 | 2 | 3;
type Busy = 'discover' | 'oauth' | 'test' | 'save' | null;
interface ServerForm { host: string; port: string; security: Security; username: string }
interface WizardForm {
  email: string; displayName: string; imap: ServerForm; smtp: ServerForm; sendImapId: boolean;
  receiveOnly: boolean; syncDays: number; credential: string;
}

const blankServer = (port: number): ServerForm => ({ host: '', port: String(port), security: 'tls', username: '' });
const INITIAL_FORM: WizardForm = { email: '', displayName: '', imap: blankServer(993), smtp: blankServer(465), sendImapId: false, receiveOnly: false, syncDays: 30, credential: '' };
/** 自动发现结果 → 可编辑表单（缺端口时用标准端口兜底，用户名回填邮箱地址）。 */
function fromServer(server: DiscoveryConfig['imap'], fallbackPort: number, fallbackUser: string): ServerForm {
  const security: Security = server.security === 'starttls' || server.security === 'none' ? server.security : 'tls';
  return { host: server.host, security, username: server.username || fallbackUser, port: String(server.port && server.port > 0 ? server.port : fallbackPort) };
}
function toServer(server: ServerForm, fallbackPort: number): DiscoveryConfig['imap'] {
  return { host: server.host.trim(), port: Number(server.port) || fallbackPort, security: server.security, username: server.username.trim() || undefined };
}
function detectProvider(address: string): OAuth2Provider | null {
  const domain = address.trim().toLowerCase().split('@')[1] ?? '';
  return GOOGLE_DOMAINS.has(domain) ? 'google' : MICROSOFT_DOMAINS.has(domain) ? 'microsoft' : null;
}
function guideText(guide: DiscoveryConfig['guide'], english: boolean): { title: string; steps: string[] } {
  const steps = (english ? guide.steps_en : []) ?? [];
  return { title: (english ? guide.title_en : '') || guide.title_zh, steps: steps.length > 0 ? steps : guide.steps_zh };
}
function oauthReason(url: string | null): string | null {
  const reason = (url ? /[?&#]oauth2=([a-z]+)/i.exec(url) : null)?.[1]?.toLowerCase() ?? null;
  return reason === 'errorstate' ? 'state' : reason;
}
function describeWizardError(error: unknown): string {
  if (!(error instanceof UnifoldApiError)) return t('accounts.error.network');
  if (error.code === 'INVALID_EMAIL') return t('accounts.error.invalidEmail');
  if (error.code === 'DISCOVERY_FAILED') return t('accounts.error.discoveryFailed');
  if (error.status === 401) return t('accounts.error.sessionExpired');
  if (error.status === 429) return t('accounts.error.rateLimited');
  return error.message || t('errors.generic');
}

/** 一台服务器的三个字段：主机、端口、加密方式（只收不发时整块置灰不可编辑）。 */
function ServerFields({ title, server, disabled, onChange, testID }: {
  title: string; server: ServerForm; disabled: boolean; onChange: (next: Partial<ServerForm>) => void; testID: string }) {
  const { colors } = useTheme();
  return (
    <View testID={testID} style={[styles.section, disabled && { opacity: 0.5 }]}>
      <Text style={[typeScale.labelMedium, { color: colors.textMuted }]}>{title}</Text>
      <AppInput testID={`${testID}-host`} label={t('mobile.accounts.wizard.host')} value={server.host} editable={!disabled} autoCapitalize="none" autoCorrect={false} keyboardType="url" onChangeText={(host) => onChange({ host })} />
      <AppInput testID={`${testID}-port`} label={t('mobile.accounts.wizard.port')} value={server.port} editable={!disabled} keyboardType="number-pad" maxLength={5} onChangeText={(port) => onChange({ port })} />
      <View style={styles.chipRow}>
        {SECURITY_CHOICES.map(({ value, labelKey }) => (
          <FilterChip key={value} testID={`${testID}-security-${value}`} label={t(labelKey)} disabled={disabled} selected={server.security === value} onPress={() => onChange({ security: value })} />
        ))}
      </View>
    </View>
  );
}

export interface AddAccountScreenProps {
  /** 注册到堆栈时由导航器注入；测试与预览可省略。 */
  navigation?: { goBack: () => void };
  client?: UnifoldClient | null;
  /** 预览 / 深链用：直接落在指定步骤，并带上已发现的服务器配置（省掉手动填表）。 */
  preview?: { step: Step; discovery: DiscoveryConfig };
}

/** 三步添加邮箱向导：自动发现 → 校对服务器 → 测试连接并加密保存。 */
export function AddAccountScreen({ navigation, client: injected, preview }: AddAccountScreenProps) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const storeClient = useAuthStore((state) => state.client);
  const client = injected === undefined ? storeClient : injected;
  const paint = switchPaint(colors);
  const [step, setStep] = useState<Step>(preview?.step ?? 1);
  const [form, setForm] = useState<WizardForm>(() => (preview ? { ...INITIAL_FORM, email: preview.discovery.email_address, displayName: preview.discovery.email_address, imap: fromServer(preview.discovery.imap, 993, preview.discovery.email_address), smtp: fromServer(preview.discovery.smtp, 465, preview.discovery.email_address) } : INITIAL_FORM));
  const [discovery, setDiscovery] = useState<DiscoveryConfig | null>(preview?.discovery ?? null);
  const [providers, setProviders] = useState<OAuth2Provider[]>([]);
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<string | null>(null);
  const [probe, setProbe] = useState<ProbeResult | null>(null);
  const patch = (next: Partial<WizardForm>) => setForm((current) => ({ ...current, ...next }));

  const finish = useCallback((account: Account) => {
    void queryClient.invalidateQueries({ queryKey: ['accounts'] });
    showSnackbar({ message: t('mobile.accounts.wizard.added', { email: account.email_address }) }); navigation?.goBack();
  }, [navigation, queryClient]);

  // 关闭 Custom Tab 后回查账号列表：后端回调把新邮箱直接入库，这里按地址认领。
  const reconcile = useCallback(async (callbackUrl: string | null) => {
    if (!client) return;
    setBusy('oauth');
    try {
      const list = await client.listAccounts();
      const added = list.accounts.find((row) => row.email_address.toLowerCase() === form.email.trim().toLowerCase());
      if (added) { finish(added); return; }
      const reason = oauthReason(callbackUrl);
      setError(reason === 'state' ? t('accounts.oauth2.errorState') : reason === 'error' ? t('accounts.oauth2.error') : t('mobile.accounts.wizard.oauthReconcile'));
    } catch (cause) { setError(describeWizardError(cause)); } finally { setBusy(null); }
  }, [client, finish, form.email]);

  // 深链 `unifold://oauth2/callback?oauth2=…` 与浏览器返回都走同一个对账入口。
  useEffect(() => {
    const sub = Linking.addEventListener('url', ({ url }) => { if (url.includes('oauth2')) void reconcile(url); });
    return () => sub.remove();
  }, [reconcile]);

  // 系统返回键：第 3 步 → 第 2 步 → 第 1 步，第 1 步交回导航器退出向导。
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (step === 1) return false;
      setError(null); setProbe(null); setStep((current) => (current === 3 ? 2 : 1));
      return true;
    });
    return () => sub.remove();
  }, [step]);

  useEffect(() => {
    if (!client) return;
    let cancelled = false;
    void client.listOAuth2Providers().then((res) => { if (!cancelled) setProviders(res.providers ?? []); }).catch(() => { if (!cancelled) setProviders([]); });
    return () => { cancelled = true; };
  }, [client]);

  function goBack() {
    setError(null); setProbe(null);
    if (step === 1) { navigation?.goBack(); return; }
    setStep((current) => (current === 3 ? 2 : 1));
  }

  function request(): ConnectionRequest {
    return { email_address: form.email.trim(), provider_code: discovery?.provider_code, credential: form.credential, imap: toServer(form.imap, 993),
      smtp: form.receiveOnly ? undefined : toServer(form.smtp, 465), send_imap_id: form.sendImapId, receive_only: form.receiveOnly };
  }

  async function discover() {
    if (!client) return;
    if (!form.email.trim()) { setError(t('mobile.accounts.wizard.emailRequired')); return; }
    setBusy('discover'); setError(null);
    try {
      const config = await client.autodiscover(form.email.trim());
      setDiscovery(config);
      patch({ displayName: config.email_address, sendImapId: config.send_imap_id,
        imap: fromServer(config.imap, 993, config.email_address), smtp: fromServer(config.smtp, 465, config.email_address) });
      setStep(2);
    } catch (cause) { setError(describeWizardError(cause)); } finally { setBusy(null); }
  }

  async function authorize(provider: OAuth2Provider) {
    if (!client) return;
    if (!form.email.trim()) { setError(t('mobile.accounts.wizard.emailRequired')); return; }
    setBusy('oauth'); setError(null);
    try {
      const { authorize_url } = await client.startOAuth2Authorize({ provider, email_address: form.email.trim() });
      const result = await WebBrowser.openAuthSessionAsync(authorize_url, OAUTH_REDIRECT);
      await reconcile(result.type === 'success' ? result.url : null);
    } catch (cause) { setError(describeWizardError(cause)); setBusy(null); }
  }

  async function test() {
    if (!client) return;
    if (!form.credential) { setError(t('accounts.credential.missing')); return; }
    setBusy('test'); setError(null); setProbe(null);
    try { setProbe(await client.testConnection(request())); } catch (cause) { setError(describeWizardError(cause)); } finally { setBusy(null); }
  }

  async function save() {
    if (!client) return;
    setBusy('save'); setError(null);
    try {
      const displayName = form.displayName.trim() || form.email.trim();
      finish(await client.createAccount({ ...request(), display_name: displayName, sync_days: form.syncDays }));
    } catch (cause) { setError(describeWizardError(cause)); } finally { setBusy(null); }
  }

  const matched = detectProvider(form.email);
  const ordered = matched && providers.includes(matched) ? [matched, ...providers.filter((item) => item !== matched)] : providers;
  const english = currentMobileLocale() === 'en-US';
  const guide = discovery ? guideText(discovery.guide, english) : null;
  const smtpState = probe?.smtp_ok === null || probe?.smtp_ok === undefined ? t('accounts.probe.smtpUntested')
    : probe.smtp_ok ? t('accounts.probe.smtpOk') : t('accounts.probe.smtpFailed');
  const diagnosis = probe?.diagnosis ? (english ? probe.diagnosis.message_en || probe.diagnosis.message_zh : probe.diagnosis.message_zh) : '';

  const stepEmail = (
    <View style={styles.section}>
      {ordered.length > 0 ? (
        <AppCard style={styles.section}>
          <Text style={[typeScale.labelMedium, { color: colors.textMuted }]}>{t('mobile.accounts.wizard.oauthTitle')}</Text>
          {ordered.map((provider) => (
            <AppButton key={provider} testID={`oauth-${provider}`} disabled={busy !== null} onPress={() => void authorize(provider)} variant={provider === matched ? 'filled' : 'outlined'} loading={busy === 'oauth' && provider === matched} label={t(provider === 'google' ? 'accounts.oauth2.google' : 'accounts.oauth2.microsoft')} />
          ))}
          <Text style={[typeScale.bodySmall, { color: colors.textFaint }]}>{t('mobile.accounts.wizard.oauthHint')}</Text>
        </AppCard>
      ) : null}
      <AppInput testID="add-account-email" label={t('accounts.wizard.emailLabel')} value={form.email} onChangeText={(email) => patch({ email })} placeholder={t('accounts.wizard.emailPlaceholder')} hint={t('accounts.wizard.emailHint')} keyboardType="email-address" autoCapitalize="none" autoCorrect={false} autoComplete="email" />
    </View>
  );

  const stepServer = discovery ? (
    <View style={styles.section}>
      <Text style={[typeScale.bodySmall, { fontFamily: fontFamily.mono, color: colors.textMuted }]}>{`${discovery.email_address} · ${t('accounts.wizard.source', { source: t(`accounts.source.${discovery.source}` as MobileTranslationKey) })}${discovery.send_imap_id ? t('accounts.wizard.imapIdSuffix') : ''}`}</Text>
      <ServerFields testID="add-account-imap" title={t('accounts.wizard.imapTitle')} server={form.imap} disabled={false} onChange={(next) => patch({ imap: { ...form.imap, ...next } })} />
      <ServerFields testID="add-account-smtp" title={t('accounts.wizard.smtpTitle')} server={form.smtp} disabled={form.receiveOnly} onChange={(next) => patch({ smtp: { ...form.smtp, ...next } })} />
      <View style={styles.chipRow}>
        {SYNC_CHOICES.map(({ days, labelKey }) => (
          <FilterChip key={days} testID={`add-account-sync-${days}`} label={t(labelKey)} selected={form.syncDays === days} onPress={() => patch({ syncDays: days })} />
        ))}
      </View>
      <View style={styles.switchRow}>
        <Text style={[typeScale.bodyLarge, { flex: 1, color: colors.text }]}>{t('accounts.wizard.receiveOnly')}</Text>
        <Switch testID="add-account-receive-only" value={form.receiveOnly} accessibilityLabel={t('accounts.wizard.receiveOnly')} onValueChange={(receiveOnly) => patch({ receiveOnly })} trackColor={{ false: paint.trackOff, true: paint.trackOn }} thumbColor={form.receiveOnly ? paint.thumbOn : paint.thumbOff} />
      </View>
      <Text style={[typeScale.bodySmall, { color: colors.textMuted }]}>{t('accounts.wizard.receiveOnlyHint')}</Text>
    </View>
  ) : null;

  const stepCredential = (
    <View style={styles.section}>
      <AppCard style={[styles.section, { borderColor: colors.warning, backgroundColor: colors.warningSoft }]}>
        <Text style={[typeScale.bodyMedium, { color: colors.warning }]}>{guide?.title || t('accounts.wizard.guideFallbackTitle')}</Text>
        {(guide?.steps ?? []).map((item, index) => <Text key={item} style={[typeScale.bodySmall, { color: colors.text }]}>{`${index + 1}. ${item}`}</Text>)}
        <Text style={[typeScale.bodySmall, { color: colors.textMuted }]}>{t('mobile.accounts.wizard.guideHint')}</Text>
      </AppCard>
      <AppInput testID="add-account-credential" label={t('accounts.credential.label')} value={form.credential} secureTextEntry onChangeText={(credential) => { setProbe(null); patch({ credential }); }} autoCapitalize="none" autoComplete="new-password" placeholder={t('accounts.credential.placeholder')} hint={t('accounts.credential.hint')} />
      {probe ? (
        <AppCard testID="add-account-probe" style={[styles.section, { borderColor: probe.ok ? colors.success : colors.destructive, backgroundColor: probe.ok ? colors.successSoft : colors.destructiveSoft }]}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.xs }}>
            {probe.ok ? <ShieldCheck size={18} color={colors.success} /> : <ShieldAlert size={18} color={colors.destructive} />}
            <Text style={[typeScale.bodyMedium, { color: probe.ok ? colors.success : colors.destructive }]}>{probe.ok ? t('accounts.probe.ok') : t('accounts.probe.failed')}</Text>
          </View>
          <Text style={[typeScale.bodySmall, { color: colors.text }]}>{t('accounts.probe.summary', { imap: probe.imap_ok ? t('accounts.probe.imapOk') : t('accounts.probe.imapFailed'), smtp: smtpState })}{probe.send_imap_id ? t('accounts.probe.imapIdSent') : ''}</Text>
          {diagnosis || probe.detail ? <Text style={[typeScale.bodySmall, { color: colors.textMuted }]}>{`${t('mobile.accounts.wizard.diagnosis')}：${diagnosis || probe.detail}`}</Text> : null}
        </AppCard>
      ) : null}
    </View>
  );

  return (
    <View testID="add-account-screen" style={[{ flex: 1 }, { backgroundColor: colors.background, paddingTop: insets.top }]}>
      <View style={styles.header}>
        <Pressable testID="add-account-back" accessibilityRole="button" onPress={goBack} style={styles.backButton} accessibilityLabel={step === 1 ? t('mobile.accounts.close') : t('mobile.accounts.wizard.backStep')}>
          {step === 1 ? <X size={22} color={colors.text} /> : <ChevronLeft size={22} color={colors.text} />}
        </Pressable>
        <View style={styles.headerText}>
          <Text accessibilityRole="header" style={[typeScale.titleMedium, { color: colors.text }]}>{t('accounts.wizard.title')}</Text>
          <Text style={[typeScale.bodySmall, tabularNums, { color: colors.textMuted }]}>{`${t('mobile.accounts.wizard.progress', { current: step, total: STEP_KEYS.length })} · ${t(STEP_KEYS[step - 1]!)}`}</Text>
        </View>
      </View>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        {error ? <Text accessibilityLiveRegion="polite" style={[typeScale.bodySmall, { padding: space.sm, borderRadius: RADIUS, color: colors.destructive, backgroundColor: colors.destructiveSoft }]}>{error}</Text> : null}
        {step === 1 ? stepEmail : step === 2 ? stepServer : stepCredential}
      </ScrollView>
      <View style={[styles.footer, { borderTopColor: colors.outline, paddingBottom: insets.bottom + space.md }]}>
        {step === 1 ? (
          <>
            <AppButton testID="add-account-cancel" label={t('accounts.wizard.cancel')} variant="text" onPress={() => navigation?.goBack()} />
            <AppButton testID="add-account-next" loading={busy === 'discover'} disabled={busy !== null} onPress={() => void discover()} label={busy === 'discover' ? t('accounts.wizard.discovering') : t('accounts.wizard.next')} />
          </>
        ) : step === 2 ? (
          <>
            <AppButton testID="add-account-prev" label={t('accounts.wizard.back')} variant="text" onPress={goBack} />
            <AppButton testID="add-account-next" disabled={!form.imap.host.trim()} onPress={() => { setError(null); setStep(3); }} label={t('accounts.wizard.next')} />
          </>
        ) : (
          <>
            <AppButton testID="add-account-prev" label={t('accounts.wizard.back')} variant="text" onPress={goBack} />
            <AppButton testID="add-account-test" variant="outlined" loading={busy === 'test'} disabled={busy !== null || !form.credential} onPress={() => void test()} label={busy === 'test' ? t('accounts.probe.testing') : t('accounts.probe.test')} />
            <AppButton testID="add-account-save" loading={busy === 'save'} disabled={busy !== null || !form.credential} onPress={() => void save()} label={busy === 'save' ? t('accounts.probe.saving') : t('accounts.probe.save')} />
          </>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.sm, paddingTop: space.sm },
  backButton: { width: MIN_TOUCH_SIZE, height: MIN_TOUCH_SIZE, alignItems: 'center', justifyContent: 'center', borderRadius: RADIUS },
  headerText: { flex: 1, gap: 2 },
  content: { padding: space.md, gap: space.md, paddingBottom: space.xl },
  section: { gap: space.sm },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: MIN_TOUCH_SIZE },
  footer: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', alignItems: 'center', gap: space.sm,
    borderTopWidth: StyleSheet.hairlineWidth, paddingHorizontal: space.md, paddingTop: space.md },
});
