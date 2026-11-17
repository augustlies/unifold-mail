/**
 * 归一（Unifold）安卓邮箱首页（Material 3）。
 * 邮件主 tab 首屏：聚合快捷入口（所有收件箱 / 未读 / 星标 / 待审批）+ 按账号折叠的文件夹树（虚拟化 FlatList）。
 */
import { useCallback, useState, type ComponentType } from 'react';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import {
  Archive, ChevronDown, ChevronUp, ClipboardCheck, FileText, Folder as FolderIcon,
  Inbox, Mail, MailOpen, Plus, Search, Send, ShieldAlert, Star, Trash2,
} from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { Account, Folder, UnifoldClient } from '@unifold/shared';

import { useAuthStore } from '../auth/authStore';
import type { InboxSelection } from '../components/AccountFolderSheet';
import { BrandMark, ProviderAvatar } from '../components/BrandMark';
import { AddressText } from '../components/ui/AddressText';
import { AppButton } from '../components/ui/Primitives';
import { t } from '../i18n/mobileI18n';
import { useTheme } from '../theme/ThemeProvider';
import { MIN_TOUCH_SIZE, radius, space } from '../theme/tokens';
import { tabularNums, typeScale } from '../theme/typography';

export interface MailboxHomeScreenProps {
  client?: UnifoldClient | null;
  onOpenInbox: (selection: InboxSelection) => void;
  onOpenApprovals?: () => void;
  onSearch?: () => void;
  onAddAccount?: () => void;
}

type IconComponent = ComponentType<{ size?: number; color?: string }>;

const ROLE_ICONS: Record<string, IconComponent> = {
  inbox: Inbox, sent: Send, drafts: FileText, starred: Star, archive: Archive, junk: ShieldAlert, trash: Trash2,
};

function folderIcon(role: string): IconComponent {
  return ROLE_ICONS[role] ?? FolderIcon;
}

function QuickItem({ testID, label, icon: Icon, onPress }: { testID: string; label: string; icon: IconComponent; onPress: () => void }) {
  const { colors } = useTheme();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [styles.quickTile, { backgroundColor: pressed ? colors.surfaceVariant : colors.surface, borderColor: colors.rim }]}
    >
      <Icon size={20} color={colors.accent} />
      <Text numberOfLines={1} style={[typeScale.labelLarge, { color: colors.text, flexShrink: 1 }]}>{label}</Text>
    </Pressable>
  );
}

interface AccountSectionProps {
  account: Account;
  client: UnifoldClient | null;
  expanded: boolean;
  onToggle: (accountId: string) => void;
  onOpenInbox: (selection: InboxSelection) => void;
}

function AccountSection({ account, client, expanded, onToggle, onOpenInbox }: AccountSectionProps) {
  const { colors } = useTheme();
  const foldersQuery = useQuery({
    queryKey: ['folders', account.id],
    queryFn: async (): Promise<Folder[]> => {
      if (!client) throw new Error('client unavailable');
      return (await client.listFolders(account.id)).folders;
    },
    enabled: expanded && client !== null,
    staleTime: 30_000,
  });

  const accountName = account.display_name || account.email_address;
  const folders = foldersQuery.data ?? [];

  return (
    <View testID={`home-account-${account.id}`} style={[styles.accountCard, { backgroundColor: colors.surface, borderColor: colors.rim }]}>
      <View style={styles.accountHeader}>
        <Pressable
          testID={`home-account-open-${account.id}`}
          accessibilityRole="button"
          accessibilityLabel={accountName}
          onPress={() => onOpenInbox({ accountId: account.id, folderRole: 'inbox' })}
          style={({ pressed }) => [styles.accountMain, { backgroundColor: pressed ? colors.surfaceVariant : 'transparent' }]}
        >
          <ProviderAvatar email={account.email_address} size={32} />
          <View style={styles.accountText}>
            <Text numberOfLines={1} style={[typeScale.titleSmall, { color: colors.text }]}>{accountName}</Text>
            {account.display_name ? <AddressText address={account.email_address} style={[typeScale.labelSmall, { color: colors.textFaint }]} /> : null}
          </View>
        </Pressable>
        <Pressable
          testID={`home-account-toggle-${account.id}`}
          accessibilityRole="button"
          accessibilityLabel={expanded ? t('mobile.home.collapseAccount', { name: accountName }) : t('mobile.home.expandAccount', { name: accountName })}
          accessibilityState={{ expanded }}
          onPress={() => onToggle(account.id)}
          style={({ pressed }) => [styles.toggleBtn, { backgroundColor: pressed ? colors.surfaceVariant : 'transparent' }]}
        >
          {expanded ? <ChevronUp size={20} color={colors.textMuted} /> : <ChevronDown size={20} color={colors.textMuted} />}
        </Pressable>
      </View>

      {expanded ? (
        <View style={[styles.folderList, { borderTopColor: colors.outline }]}>
          {foldersQuery.isPending ? (
            <View style={styles.folderState}>
              <ActivityIndicator size="small" color={colors.accent} />
              <Text style={[typeScale.bodySmall, { color: colors.textMuted }]}>{t('mobile.home.foldersLoading')}</Text>
            </View>
          ) : foldersQuery.isError ? (
            <View style={styles.folderState}>
              <Text style={[typeScale.bodySmall, { color: colors.destructive }]}>{t('mobile.home.foldersError')}</Text>
              <AppButton label={t('mail.thread.retry')} variant="outlined" onPress={() => void foldersQuery.refetch()} />
            </View>
          ) : folders.length === 0 ? (
            <View style={styles.folderState}>
              <Text style={[typeScale.bodySmall, { color: colors.textFaint }]}>{t('mobile.home.noFolders')}</Text>
            </View>
          ) : (
            folders.map((folder) => {
              const Icon = folderIcon(folder.role);
              const label = folder.display_name || folder.remote_name;
              const a11yLabel = folder.unread_count > 0 ? `${label}, ${t('mobile.inbox.unreadCount', { count: folder.unread_count })}` : label;
              return (
                <Pressable
                  key={folder.id}
                  testID={`home-folder-${account.id}-${folder.id}`}
                  accessibilityRole="button"
                  accessibilityLabel={a11yLabel}
                  onPress={() => onOpenInbox({ accountId: account.id, folderRole: folder.role, folderId: folder.id, folderName: label })}
                  style={({ pressed }) => [styles.folderRow, { backgroundColor: pressed ? colors.surfaceVariant : 'transparent' }]}
                >
                  <Icon size={18} color={colors.textMuted} />
                  <Text numberOfLines={1} style={[typeScale.bodyMedium, styles.folderName, { color: colors.text }]}>{label}</Text>
                  {folder.unread_count > 0 ? (
                    <Text testID={`home-folder-unread-${account.id}-${folder.id}`} style={[typeScale.labelMedium, tabularNums, { color: colors.accent }]}>
                      {folder.unread_count}
                    </Text>
                  ) : null}
                </Pressable>
              );
            })
          )}
        </View>
      ) : null}
    </View>
  );
}

/** 邮箱首页主屏。 */
export function MailboxHomeScreen({ client: injected, onOpenInbox, onOpenApprovals, onSearch, onAddAccount }: MailboxHomeScreenProps) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const storeClient = useAuthStore((state) => state.client);
  const client = injected === undefined ? storeClient : injected;
  const [expandedMap, setExpandedMap] = useState<Record<string, boolean>>({});

  const accountsQuery = useQuery({
    queryKey: ['accounts'],
    queryFn: async (): Promise<Account[]> => (client ? (await client.listAccounts()).accounts : []),
    enabled: client !== null,
  });
  const accounts = accountsQuery.data ?? [];

  const toggleAccount = useCallback((accountId: string) => {
    setExpandedMap((prev) => ({ ...prev, [accountId]: !(prev[accountId] ?? true) }));
  }, []);

  const header = (
    <View style={styles.quickSection}>
      <Text style={[typeScale.labelMedium, { color: colors.textFaint, marginBottom: space.sm }]}>{t('mobile.home.quickAccess')}</Text>
      <View style={styles.quickGrid}>
        <QuickItem testID="home-quick-all" label={t('mail.sidebar.viewInbox')} icon={Inbox} onPress={() => onOpenInbox({ accountId: null, folderRole: 'inbox' })} />
        <QuickItem testID="home-quick-unread" label={t('mobile.home.unread')} icon={MailOpen} onPress={() => onOpenInbox({ accountId: null, folderRole: 'inbox', unreadOnly: true })} />
        <QuickItem testID="home-quick-starred" label={t('mobile.home.starred')} icon={Star} onPress={() => onOpenInbox({ accountId: null, folderRole: 'starred' })} />
        <QuickItem testID="home-quick-approvals" label={t('nav.approvals')} icon={ClipboardCheck} onPress={() => onOpenApprovals?.()} />
      </View>
      {accounts.length > 0 ? (
        <Text style={[typeScale.labelMedium, { color: colors.textFaint, marginTop: space.lg, marginBottom: space.xs }]}>{t('mail.mobile.mailboxes')}</Text>
      ) : null}
    </View>
  );

  const emptyState = (
    <View testID="home-empty" style={styles.emptyState}>
      {accountsQuery.isPending ? (
        <ActivityIndicator color={colors.accent} />
      ) : accountsQuery.isError ? (
        <>
          <Mail size={28} strokeWidth={1.5} color={colors.textFaint} />
          <Text style={[typeScale.bodyMedium, { color: colors.textMuted, textAlign: 'center' }]}>{t('mobile.home.accountsError')}</Text>
          <AppButton label={t('mail.thread.retry')} variant="outlined" onPress={() => void accountsQuery.refetch()} />
        </>
      ) : (
        <>
          <Mail size={28} strokeWidth={1.5} color={colors.textFaint} />
          <Text style={[typeScale.bodyMedium, { color: colors.textMuted, textAlign: 'center' }]}>{t('mobile.home.noAccounts')}</Text>
          {onAddAccount ? (
            <AppButton testID="home-add-account" label={t('mobile.home.addAccount')} icon={<Plus size={16} color={colors.onPrimary} />} onPress={onAddAccount} />
          ) : null}
        </>
      )}
    </View>
  );

  return (
    <View testID="mailbox-home-screen" style={[styles.screen, { backgroundColor: colors.background }]}>
      <View style={[styles.appBar, { backgroundColor: colors.surface, paddingTop: insets.top, paddingLeft: insets.left + space.lg, paddingRight: insets.right + space.sm }]}>
        <View style={styles.brandRow}>
          <BrandMark size={24} />
          <Text accessibilityRole="header" style={[typeScale.headlineSmall, { color: colors.text }]}>{t('mobile.home.title')}</Text>
        </View>
        {onSearch ? (
          <Pressable testID="home-search" accessibilityRole="button" accessibilityLabel={t('mail.search.inputLabel')} onPress={onSearch} style={({ pressed }) => [styles.iconButton, { opacity: pressed ? 0.7 : 1 }]}>
            <Search size={20} color={colors.text} />
          </Pressable>
        ) : null}
      </View>

      <FlatList
        testID="home-account-list"
        data={accounts}
        extraData={expandedMap}
        keyExtractor={(item) => item.id}
        ListHeaderComponent={header}
        ListEmptyComponent={emptyState}
        renderItem={({ item }) => (
          <AccountSection account={item} client={client} expanded={expandedMap[item.id] ?? true} onToggle={toggleAccount} onOpenInbox={onOpenInbox} />
        )}
        refreshControl={
          <RefreshControl refreshing={accountsQuery.isRefetching} onRefresh={() => void accountsQuery.refetch()} colors={[colors.accent]} tintColor={colors.accent} progressBackgroundColor={colors.surface} />
        }
        contentContainerStyle={[styles.listContent, { paddingBottom: insets.bottom + space.xl }]}
        initialNumToRender={8}
        maxToRenderPerBatch={8}
        windowSize={5}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  appBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingBottom: space.sm },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: MIN_TOUCH_SIZE },
  iconButton: { width: MIN_TOUCH_SIZE, height: MIN_TOUCH_SIZE, alignItems: 'center', justifyContent: 'center', borderRadius: MIN_TOUCH_SIZE / 2 },
  listContent: { paddingHorizontal: space.lg, paddingTop: space.md, gap: space.md },
  quickSection: { marginBottom: space.xs },
  quickGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  quickTile: { flexBasis: '48%', flexGrow: 1, minHeight: MIN_TOUCH_SIZE + space.xs, flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.md, borderRadius: radius.control, borderWidth: 1 },
  accountCard: { borderRadius: radius.card, borderWidth: 1, overflow: 'hidden' },
  accountHeader: { flexDirection: 'row', alignItems: 'center' },
  accountMain: { flex: 1, minHeight: MIN_TOUCH_SIZE + space.sm, flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.md, paddingVertical: space.sm },
  accountText: { flex: 1 },
  toggleBtn: { width: MIN_TOUCH_SIZE, height: MIN_TOUCH_SIZE, alignItems: 'center', justifyContent: 'center' },
  folderList: { borderTopWidth: StyleSheet.hairlineWidth, paddingVertical: space.xs },
  folderRow: { minHeight: MIN_TOUCH_SIZE, flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg },
  folderName: { flex: 1 },
  folderState: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.sm, padding: space.md },
  emptyState: { alignItems: 'center', justifyContent: 'center', gap: space.md, paddingVertical: space.xxl },
});
