/** 归一（Unifold）安卓控制台 · AI 钥匙列表（M9-T10）：列出令牌的名称、等宽前缀、权限徽章、邮箱范围、发信确认策略、
 * 最近使用 / 过期 / 已吊销时间；未吊销项可「吊销」，先弹 M3 二次确认再调 `revokeAgentToken`。签发成功的一次性明文
 * 交给 `TokenCreatedDialog` 展示，列表本身永远拿不到明文。
 *
 * M9-FIX2：时间统一走 `formatDateTime`（中文不再落成美式顺序）；元信息标签统一不带冒号、固定标签列宽，
 * 1.3 倍字号下标签换行也不挤压值；一次性明文弹窗按令牌 id 重新挂载，第二次签发不会带着上次的
 * 「已复制 / 确认关闭」状态。 */
import { useState } from 'react';
import { FlatList, Modal, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRound, Plus, Trash2 } from 'lucide-react-native';

import { UnifoldApiError, type Account, type AgentPermissionLevel, type AgentToken,
  type CreateAgentTokenInput, type CreateAgentTokenResult, type UnifoldClient } from '@unifold/shared';

import { useAuthStore } from '../auth/authStore';
import { formatDateTime } from '../i18n/formatDateTime';
import { t, type MobileTranslationKey } from '../i18n/mobileI18n';
import { useTheme } from '../theme/ThemeProvider';
import { MIN_TOUCH_SIZE, radius, shadows as shadowTokens, space } from '../theme/tokens';
import { fontFamily, tabularNums, typeScale } from '../theme/typography';
import { CreateTokenModal } from '../components/CreateTokenModal';
import { showSnackbar } from '../components/SnackbarHost';
import { TokenCreatedDialog } from '../components/TokenCreatedDialog';
import { AppBadge, AppButton, AppCard, type AppBadgeVariant } from '../components/ui/Primitives';

const TOKENS_KEY = ['agent-tokens'] as const;
const ACCOUNTS_KEY = ['accounts'] as const;
/** 权限档位 → 徽章配色（越危险越醒目）与文案键。 */
const PERMISSION_VARIANT: Record<AgentPermissionLevel, AppBadgeVariant> = { read: 'default', organize: 'warning', send: 'destructive' };
const PERMISSION_LABEL: Record<AgentPermissionLevel, MobileTranslationKey> = {
  read: 'tokens.permission.read', organize: 'tokens.permission.organize', send: 'tokens.permission.send' };

/** 失败原因：401/403/429 用专门文案，其余回后端消息或通用文案。 */
function describeError(error: unknown): string {
  if (!(error instanceof UnifoldApiError)) return t('errors.network');
  if (error.status === 401) return t('errors.invalidCredentials');
  if (error.status === 403) return t('errors.agentForbiddenTokenAdmin');
  if (error.status === 429) return t('errors.rateLimited');
  return error.message || t('errors.generic');
}

/** 毫秒时间戳 → 当前界面语言的本地时间；0 表示「从未使用 / 永不过期」。 */
function formatStamp(ms: number, neverKey: MobileTranslationKey): string {
  return ms ? formatDateTime(ms) : t(neverKey);
}

/** 邮箱范围：`["*"]` 显示「全部邮箱」，否则把 id 换成用户认得的邮箱地址。 */
function scopeLabel(token: AgentToken, accounts: Account[]): string {
  if (token.allowed_account_ids.includes('*')) return t('tokens.row.allAccounts');
  return token.allowed_account_ids.map((id) => accounts.find((account) => account.id === id)?.email_address ?? id).join(', ');
}

/** 发信确认策略：需人工确认，或免确认直发 + 每日上限。 */
function approvalLabel(token: AgentToken): string {
  return token.require_send_approval ? t('tokens.row.requireApproval') : t('tokens.row.autoSend', { count: token.daily_send_limit });
}

/** 元信息标签列宽：四字标签（发信确认 / 最近使用 / 过期时间）在 1.3 倍字号下仍单行。 */
const META_LABEL_WIDTH = 76;

/** 元信息一行：左侧固定宽度弱化标签 + 右侧值（数字用等宽字形对齐，所有值左边缘对齐成一列）。 */
function MetaRow({ label, value }: { label: string; value: string }) {
  const { colors } = useTheme();
  return (
    <View style={styles.metaRow}>
      <Text style={[typeScale.labelSmall, styles.metaLabel, { color: colors.textFaint }]}>{label}</Text>
      <Text numberOfLines={2} style={[typeScale.bodySmall, tabularNums, styles.metaValue, { color: colors.text }]}>{value}</Text>
    </View>
  );
}

/** 一张令牌卡：身份、权限、范围、策略、时间与吊销入口。 */
function TokenCard({ token, accounts, revoking, locked, onRevoke }: {
  token: AgentToken; accounts: Account[]; revoking: boolean; locked: boolean; onRevoke: (token: AgentToken) => void;
}) {
  const { colors } = useTheme();
  const revoked = token.revoked_at > 0;
  const meta = [
    { label: t('tokens.row.scope'), value: scopeLabel(token, accounts) },
    ...(token.permission_level === 'send' ? [{ label: t('tokens.row.approval'), value: approvalLabel(token) }] : []),
    { label: t('tokens.row.lastUsed'), value: formatStamp(token.last_used_at, 'tokens.row.neverUsed') },
    { label: t('tokens.row.expires'), value: formatStamp(token.expires_at, 'tokens.row.neverExpires') },
    ...(revoked ? [{ label: t('tokens.row.revokedBadge'), value: formatStamp(token.revoked_at, 'tokens.row.neverUsed') }] : []),
  ];
  return (
    <AppCard testID={`agent-token-${token.id}`} style={revoked ? styles.revokedCard : undefined}>
      <View style={styles.cardHead}>
        <Text numberOfLines={1} style={[typeScale.titleMedium, styles.name, { color: revoked ? colors.textMuted : colors.text }]}>{token.name}</Text>
        <AppBadge testID={`agent-token-badge-${token.id}`} variant={revoked ? 'destructive' : PERMISSION_VARIANT[token.permission_level]}
          label={revoked ? t('tokens.row.revokedBadge') : t(PERMISSION_LABEL[token.permission_level])} />
      </View>
      <Text style={[typeScale.bodySmall, styles.prefix, { color: colors.textMuted }]}>{token.token_prefix}…</Text>
      {meta.map((row) => <MetaRow key={row.label} label={row.label} value={row.value} />)}
      {revoked ? null : (
        <Pressable testID={`token-revoke-${token.id}`} accessibilityRole="button" accessibilityLabel={`${t('tokens.row.revoke')} ${token.name}`}
          accessibilityState={{ disabled: locked || revoking }} disabled={locked || revoking} onPress={() => onRevoke(token)}
          style={({ pressed }) => [styles.revoke, { backgroundColor: pressed ? colors.destructiveSoft : 'transparent', opacity: locked ? 0.45 : 1 }]}>
          <Trash2 size={16} color={colors.destructive} />
          <Text style={[typeScale.labelLarge, { color: colors.destructive }]}>{revoking ? t('tokens.row.revoking') : t('tokens.row.revoke')}</Text>
        </Pressable>
      )}
    </AppCard>
  );
}

/** 加载骨架：两张灰条卡，避免居中转圈（DESIGN.md）。 */
function TokenSkeleton() {
  const { colors } = useTheme();
  return (
    <View testID="tokens-loading" accessibilityLabel={t('tokens.page.loading')} style={styles.skeletonList}>
      {[0, 1].map((key) => (
        <View key={key} style={[styles.skeletonCard, { backgroundColor: colors.surface, borderColor: colors.outline }]}>
          <View style={[styles.skeletonBar, { width: '38%', backgroundColor: colors.surfaceVariant }]} />
          <View style={[styles.skeletonBar, { width: '62%', backgroundColor: colors.surfaceVariant }]} />
        </View>
      ))}
    </View>
  );
}

export interface AgentTokensViewProps {
  /** 缺省用登录状态机里的客户端（测试与预览可注入）。 */
  client?: UnifoldClient | null;
  /** 缺省用登录状态机里的服务器地址，用于 MCP 配置。 */
  serverUrl?: string;
}

/** 控制台「AI 钥匙」页：列表 + 创建 + 一次性明文 + 吊销。 */
export function AgentTokensView({ client: injected, serverUrl: injectedUrl }: AgentTokensViewProps) {
  const { colors, scheme } = useTheme();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const storeClient = useAuthStore((state) => state.client);
  const storeUrl = useAuthStore((state) => state.serverUrl);
  const client = injected === undefined ? storeClient : injected;
  const serverUrl = injectedUrl ?? storeUrl;
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<CreateAgentTokenResult | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<AgentToken | null>(null);

  const tokensQuery = useQuery({ queryKey: TOKENS_KEY, enabled: client !== null,
    queryFn: async () => (client ? client.listAgentTokens() : { tokens: [] }) });
  const accountsQuery = useQuery({ queryKey: ACCOUNTS_KEY, enabled: client !== null,
    queryFn: async (): Promise<Account[]> => (client ? (await client.listAccounts()).accounts : []) });

  const create = useMutation({
    mutationFn: (input: CreateAgentTokenInput) => (client ? client.createAgentToken(input) : Promise.reject(new Error('client unavailable'))),
    onSuccess: (result) => { setCreated(result); setCreating(false); void queryClient.invalidateQueries({ queryKey: TOKENS_KEY }); },
  });
  const revoke = useMutation({
    mutationFn: (id: string) => (client ? client.revokeAgentToken(id) : Promise.reject(new Error('client unavailable'))),
    onSuccess: (token) => { showSnackbar({ message: t('tokens.page.revoked', { name: token.name }) }); void queryClient.invalidateQueries({ queryKey: TOKENS_KEY }); },
    onError: (error) => showSnackbar({ message: describeError(error) }),
    onSettled: () => setRevokeTarget(null),
  });

  const rows = tokensQuery.data?.tokens ?? [];
  const accounts = accountsQuery.data ?? [];
  return (
    <View testID="agent-tokens-view" style={styles.screen}>
      <FlatList testID="agent-tokens-list" data={rows} keyExtractor={(item) => item.id}
        contentContainerStyle={[styles.listContent, { paddingBottom: insets.bottom + space.md }]}
        ItemSeparatorComponent={() => <View style={styles.gap} />}
        refreshControl={<RefreshControl refreshing={tokensQuery.isRefetching && !tokensQuery.isPending} onRefresh={() => void tokensQuery.refetch()}
          colors={[colors.accent]} tintColor={colors.accent} progressBackgroundColor={colors.surface} />}
        ListHeaderComponent={(
          <View style={styles.intro}>
            <Text style={[typeScale.bodySmall, { color: colors.textMuted }]}>{t('tokens.page.subtitle')}</Text>
            <AppButton testID="tokens-create" label={t('tokens.page.create')} icon={<Plus size={18} color={colors.onPrimary} />}
              onPress={() => setCreating(true)} fullWidth />
          </View>
        )}
        renderItem={({ item }) => (
          <TokenCard token={item} accounts={accounts} revoking={revoke.isPending && revoke.variables === item.id}
            locked={revoke.isPending} onRevoke={setRevokeTarget} />
        )}
        ListEmptyComponent={tokensQuery.isPending ? <TokenSkeleton /> : tokensQuery.isError ? (
          <View style={styles.state}>
            <Text style={[typeScale.bodyMedium, styles.stateText, { color: colors.textMuted }]}>{describeError(tokensQuery.error)}</Text>
            <AppButton label={t('tokens.page.retry')} variant="outlined" onPress={() => void tokensQuery.refetch()} />
          </View>
        ) : (
          <View style={styles.state}>
            <KeyRound size={28} strokeWidth={1.5} color={colors.textFaint} />
            <Text style={[typeScale.bodyMedium, styles.stateText, { color: colors.textMuted }]}>{t('tokens.page.emptyTitle')}</Text>
            <Text style={[typeScale.bodySmall, styles.stateText, { color: colors.textFaint }]}>{t('tokens.page.emptyHint')}</Text>
          </View>
        )} />
      <CreateTokenModal open={creating} accounts={accounts} submitting={create.isPending}
        submitError={create.isError ? describeError(create.error) : null} onClose={() => setCreating(false)} onSubmit={(values) => create.mutate(values)} />
      {/* key 按令牌 id 重挂载：第二次签发的明文不能继承上次的「已复制 / 确认关闭」状态。 */}
      <TokenCreatedDialog key={created?.id ?? 'none'} created={created} serverUrl={serverUrl} onClose={() => setCreated(null)} />
      {revokeTarget ? (
        <Modal visible transparent animationType="fade" statusBarTranslucent onRequestClose={() => setRevokeTarget(null)}>
          <View style={styles.dialogRoot}>
            <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.text, opacity: 0.45 }]} />
            <View testID="token-revoke-dialog" accessibilityViewIsModal style={[styles.dialog, {
              backgroundColor: colors.popover, borderColor: colors.rim, boxShadow: shadowTokens[scheme].float,
            }]}>
              <Text accessibilityRole="header" style={[typeScale.titleMedium, { color: colors.text }]}>{t('mobile.gateway.revokeTitle')}</Text>
              <Text style={[typeScale.bodyMedium, { color: colors.textMuted }]}>{t('tokens.page.revokeConfirm', { name: revokeTarget.name })}</Text>
              <View style={styles.dialogActions}>
                <AppButton testID="token-revoke-cancel" label={t('tokens.create.cancel')} variant="text" onPress={() => setRevokeTarget(null)} />
                <AppButton testID="token-revoke-confirm" label={t('tokens.row.revoke')} variant="destructive" onPress={() => revoke.mutate(revokeTarget.id)} />
              </View>
            </View>
          </View>
        </Modal>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  listContent: { padding: space.md, gap: space.sm, flexGrow: 1 },
  intro: { gap: space.md, paddingBottom: space.sm }, gap: { height: space.sm },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  name: { flex: 1 }, prefix: { fontFamily: fontFamily.mono },
  metaRow: { flexDirection: 'row', alignItems: 'flex-start', gap: space.xs },
  metaLabel: { width: META_LABEL_WIDTH, flexShrink: 0 },
  metaValue: { flex: 1 },
  revokedCard: { opacity: 0.72 },
  revoke: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.xs, minHeight: MIN_TOUCH_SIZE, borderRadius: radius.control, alignSelf: 'flex-start', paddingHorizontal: space.md },
  state: { alignItems: 'center', gap: space.sm, paddingVertical: space.xl, paddingHorizontal: space.lg },
  stateText: { textAlign: 'center' },
  skeletonList: { gap: space.sm, paddingTop: space.xs },
  skeletonCard: { gap: space.sm, padding: space.lg, borderRadius: radius.control, borderWidth: 1 },
  skeletonBar: { height: 12, borderRadius: radius.control },
  dialogRoot: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: space.xl },
  dialog: { width: '100%', maxWidth: 420, gap: space.md, padding: space.xl, borderRadius: radius.control, borderWidth: 1 },
  dialogActions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: space.sm },
});
