import { M3Card } from '../components/m3/M3Card';
import { M3Button } from '../components/m3/M3Button';
/**
 * 归一（Unifold）安卓控制台 · 邮箱账号列表（M9-T11）。
 *
 * 每个邮箱一张卡：品牌头像、等宽邮箱地址、状态徽章（正常 / 同步中 / 网络异常 / 授权失效）、
 * 收信服务器与同步范围、上次同步时间；授权失效的卡换成赭红提示条并给「重新授权」入口。
 * 顶栏右侧是「添加邮箱」；卡片上的「编辑」打开 `AccountEditSheet`（资料、同步策略、换授权码、
 * 立即同步、移除邮箱）。列表走 react-query 缓存，下拉刷新与保存后都会重新拉取。
 *
 * M9-FIX2：「上次同步」只显示时间（标签已经说了是上次同步，不再重复一遍）；时间统一走
 * `formatDateTime`，中文不再落成美式顺序；列表底部留出系统导航栏高度，滚到底最后一张卡
 * 不会被系统导航栏挡住。
 */
import { useCallback, useEffect, useState } from 'react';
import { FlatList, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as Clipboard from 'expo-clipboard';
import { Copy, MailPlus, Pencil, Plus, ShieldAlert } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { Account, UnifoldClient } from '@unifold/shared';

import { useAuthStore } from '../auth/authStore';
import { AccountEditSheet, describeAccountError } from '../components/AccountEditSheet';
import { ProviderAvatar } from '../components/BrandMark';
import { showSnackbar } from '../components/SnackbarHost';
import { formatDateTime } from '../i18n/formatDateTime';
import { t, type MobileTranslationKey } from '../i18n/mobileI18n';
import { useTheme } from '../theme/ThemeProvider';
import { RADIUS, space } from '../theme/tokens';
import { fontFamily, tabularNums, typeScale } from '../theme/typography';
import { AppBadge, type AppBadgeVariant } from '../components/ui/Primitives';
import { AddressText } from '../components/ui/AddressText';

const ACCOUNTS_KEY = ['accounts'] as const;

/** 服务商代码（后端 `provider_code`）→ 词典键，未知代码回「自定义邮箱」。 */
const PROVIDERS: Record<string, MobileTranslationKey> = {
  netease: 'accounts.provider.netease', qq: 'accounts.provider.qq', gmail: 'accounts.provider.gmail',
  outlook: 'accounts.provider.outlook', icloud: 'accounts.provider.icloud', aliyun: 'accounts.provider.aliyun',
  tencent_exmail: 'accounts.provider.tencentExmail', netease_qiye: 'accounts.provider.neteaseQiye', custom: 'accounts.provider.custom',
};

/** 状态 → 徽章配色与文案：正常鼠尾草、同步中中性、网络异常赭黄、授权失效赭红。 */
const STATUS_VARIANT: Record<Account['status'], AppBadgeVariant> = {
  active: 'success', syncing: 'default', network_error: 'warning', auth_error: 'destructive' };
const STATUS_LABEL: Record<Account['status'], MobileTranslationKey> = {
  active: 'accounts.status.active', syncing: 'accounts.status.syncing',
  network_error: 'accounts.status.networkError', auth_error: 'accounts.status.authError' };

/** 同步范围：0 表示全部邮件。 */
function syncRange(days: number): string {
  return days > 0 ? t('accounts.sync.recentDays', { days }) : t('accounts.sync.all');
}

/** 上次同步时间；0 表示还没有同步过。值只给时间，标签已经写明是「上次同步」。 */
function lastSynced(ms: number): string {
  return ms ? formatDateTime(ms) : t('mobile.accounts.neverSynced');
}

/** 元信息一行：左侧弱化标签 + 右侧值（服务器与时间用等宽字形对齐）。 */
function MetaRow({ label, value }: { label: string; value: string }) {
  const { colors } = useTheme();
  return (
    <View style={styles.metaRow}>
      <Text style={[typeScale.labelSmall, { color: colors.textFaint }]}>{label}</Text>
      <Text numberOfLines={1} style={[typeScale.bodySmall, tabularNums, styles.metaValue, { color: colors.text }]}>{value}</Text>
    </View>
  );
}

/** 一张邮箱卡：身份、状态、服务器、同步范围与编辑 / 重新授权入口。 */
function AccountCard({ account, busy, onEdit, onReauth }: {
  account: Account; busy: boolean; onEdit: () => void; onReauth: () => void;
}) {
  const { colors } = useTheme();
  const flagged = account.status === 'auth_error';
  const copyAddress = async () => {
    let copied = false;
    try {
      copied = await Clipboard.setStringAsync(account.email_address);
    } catch {
      // The system clipboard may be unavailable.
    }
    showSnackbar({ message: copied ? t('mobile.accounts.addressCopied') : t('mobile.accounts.addressCopyFailed') });
  };
  return (
    <View testID={`account-card-${account.id}`} style={flagged ? styles.flagged : undefined}><M3Card variant="elevated">
      <View style={styles.head}>
        <ProviderAvatar email={account.email_address} size={32} />
        <View style={styles.headText}>
          <AddressText address={account.email_address} style={[typeScale.bodyLarge, styles.email, { color: colors.text }]} />
          <Text numberOfLines={1} style={[typeScale.bodySmall, { color: colors.textMuted }]}>
            {account.display_name || t(PROVIDERS[account.provider_code] ?? 'accounts.provider.custom')}
          </Text>
        </View>
        <AppBadge testID={`account-status-${account.id}`} variant={STATUS_VARIANT[account.status]} label={t(STATUS_LABEL[account.status] ?? 'accounts.status.active')} />
      </View>
      <View style={styles.meta}>
        <MetaRow label={t('mobile.accounts.serverLabel')} value={`${account.imap_host}:${account.imap_port}`} />
        <MetaRow label={t('mobile.accounts.syncRangeLabel')} value={syncRange(account.sync_days)} />
        <MetaRow label={t('mobile.accounts.lastSyncLabel')} value={lastSynced(account.last_synced_at)} />
      </View>
      {account.receive_only ? <AppBadge label={t('accounts.card.receiveOnlyBadge')} /> : null}
      {flagged ? (
        <View style={[styles.warning, { backgroundColor: colors.destructiveSoft }]}>
          <ShieldAlert size={16} color={colors.destructive} />
          <Text style={[typeScale.bodySmall, styles.warningText, { color: colors.destructive }]}>{t('mobile.accounts.reauthHint')}</Text>
        </View>
      ) : null}
      <View style={styles.actions}>
        <M3Button testID={`account-copy-address-${account.id}`} label={t('mobile.accounts.copyAddress')} variant="text"
          leadingIcon={color => <Copy size={16} color={color} />} onPress={() => void copyAddress()} />
        <M3Button testID={`account-edit-${account.id}`} label={t('accounts.card.edit')} variant="text" leadingIcon={color => <Pencil size={16} color={color} />} onPress={onEdit} />
        {flagged ? (
          <M3Button testID={`account-reauth-${account.id}`} label={t('mobile.accounts.reauth')} variant="tonal" busy={busy} disabled={busy} onPress={onReauth} />
        ) : null}
      </View>
    </M3Card></View>
  );
}

/** 加载骨架：两张灰条卡，避免居中转圈（DESIGN.md）。 */
function AccountSkeleton() {
  const { colors } = useTheme();
  return (
    <View testID="accounts-loading" accessibilityLabel={t('accounts.page.loading')} style={styles.skeletonList}>
      {[0, 1].map((key) => (
        <View key={key} style={[styles.skeletonCard, { backgroundColor: colors.surface, borderColor: colors.outline }]}>
          <View style={[styles.skeletonBar, { width: '48%', backgroundColor: colors.surfaceVariant }]} />
          <View style={[styles.skeletonBar, { width: '72%', backgroundColor: colors.surfaceVariant }]} />
        </View>
      ))}
    </View>
  );
}

export interface AccountsViewProps {
  /** 缺省用登录状态机里的客户端（测试与预览可注入）。 */
  client?: UnifoldClient | null;
  /** 顶栏「添加邮箱」入口：父级压栈到三步添加向导。 */
  onAddAccount: () => void;
  /** 预览 / 深链用：列表到位后自动展开这个邮箱的编辑面板。 */
  initialEditAccountId?: string;
}

/** 控制台「邮箱账号」页：列表 + 添加入口 + 编辑面板。 */
export function AccountsView({ client: injected, onAddAccount, initialEditAccountId }: AccountsViewProps) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const storeClient = useAuthStore((state) => state.client);
  const client = injected === undefined ? storeClient : injected;
  const [editTarget, setEditTarget] = useState<Account | null>(null);
  const [credentialOpen, setCredentialOpen] = useState(false);

  const accountsQuery = useQuery({ queryKey: ACCOUNTS_KEY, enabled: client !== null,
    queryFn: async (): Promise<Account[]> => (client ? (await client.listAccounts()).accounts : []) });
  const rows = accountsQuery.data ?? [];
  const refresh = useCallback(() => { void queryClient.invalidateQueries({ queryKey: ACCOUNTS_KEY }); }, [queryClient]);

  // 预览 / 深链：等列表到位后自动展开指定邮箱的编辑面板（只做一次）。
  useEffect(() => {
    if (!initialEditAccountId || editTarget) return;
    const found = rows.find((row) => row.id === initialEditAccountId);
    if (found) setEditTarget(found);
  }, [initialEditAccountId, editTarget, rows]);

  const openEdit = (account: Account, credential = false) => { setCredentialOpen(credential); setEditTarget(account); };

  return (
    <View testID="accounts-view" style={styles.screen}>
      <FlatList testID="accounts-list" data={rows} keyExtractor={(item) => item.id}
        contentContainerStyle={[styles.listContent, { paddingBottom: insets.bottom + space.md }]}
        ItemSeparatorComponent={() => <View style={styles.gap} />}
        refreshControl={<RefreshControl refreshing={accountsQuery.isRefetching && !accountsQuery.isPending} onRefresh={() => void accountsQuery.refetch()}
          colors={[colors.accent]} tintColor={colors.accent} progressBackgroundColor={colors.surface} />}
        ListHeaderComponent={(
          <View style={styles.intro}>
            <View style={styles.introText}>
              <Text style={[typeScale.bodySmall, { color: colors.textMuted }]}>{t('accounts.page.subtitle')}</Text>
              <Text style={[typeScale.labelMedium, tabularNums, { color: colors.textFaint }]}>{t('accounts.page.boundCount', { count: rows.length })}</Text>
            </View>
            <M3Button testID="accounts-add" label={t('accounts.page.add')} leadingIcon={color => <Plus size={18} color={color} />} onPress={onAddAccount} />
          </View>
        )}
        renderItem={({ item }) => (
          <AccountCard account={item} busy={false} onEdit={() => openEdit(item)}
            onReauth={() => openEdit(item, true)} />
        )}
        ListEmptyComponent={accountsQuery.isPending ? <AccountSkeleton /> : accountsQuery.isError ? (
          <View style={styles.state}>
            <Text style={[typeScale.bodyMedium, styles.stateText, { color: colors.textMuted }]}>{describeAccountError(accountsQuery.error)}</Text>
            <M3Button testID="accounts-retry" label={t('mobile.accounts.retry')} variant="outlined" onPress={() => void accountsQuery.refetch()} />
          </View>
        ) : (
          <View style={styles.state}>
            <MailPlus size={28} strokeWidth={1.5} color={colors.textFaint} />
            <Text style={[typeScale.bodyMedium, styles.stateText, { color: colors.textMuted }]}>{t('accounts.page.emptyTitle')}</Text>
            <Text style={[typeScale.bodySmall, styles.stateText, { color: colors.textFaint }]}>{t('accounts.page.emptyHint')}</Text>
            <M3Button testID="accounts-add-empty" label={t('mobile.accounts.addFirst')} onPress={onAddAccount} />
          </View>
        )} />
      <AccountEditSheet account={editTarget} client={client} credentialOpen={credentialOpen}
        onClose={() => setEditTarget(null)} onChanged={refresh} />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  listContent: { padding: space.md, gap: space.sm, flexGrow: 1 },
  intro: { flexDirection: 'row', alignItems: 'flex-start', flexWrap: 'wrap', gap: space.md, paddingBottom: space.sm },
  introText: { flex: 1, gap: space.xs, minWidth: 180 },
  gap: { height: space.sm },
  head: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  headText: { flex: 1, gap: 2 },
  email: { fontFamily: fontFamily.mono },
  meta: { gap: space.xs },
  metaRow: { flexDirection: 'row', alignItems: 'flex-start', gap: space.xs },
  metaValue: { flex: 1 },
  flagged: { borderColor: 'transparent', borderLeftWidth: 3 },
  warning: { flexDirection: 'row', alignItems: 'flex-start', gap: space.xs, padding: space.sm, borderRadius: RADIUS },
  warningText: { flex: 1 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm },
  state: { alignItems: 'center', gap: space.sm, paddingVertical: space.xl, paddingHorizontal: space.lg },
  stateText: { textAlign: 'center' },
  skeletonList: { gap: space.sm, paddingTop: space.xs },
  skeletonCard: { gap: space.sm, padding: space.lg, borderRadius: RADIUS, borderWidth: 1 },
  skeletonBar: { height: 12, borderRadius: RADIUS },
});
