/**
 * 归一（Unifold）安卓邮箱首页（Material 3）。
 * 一级首页：聚合快捷入口 + 无折叠账号列表（名称/地址/总未读）+ 常用文件夹平铺；
 * 二级账号文件夹页：点击账号进入，列出该账号全部标准与自定义文件夹及未读数；
 * 点击文件夹进入三级邮件列表（InboxScreen），系统返回逐级还原。
 */
import { useCallback, useEffect, useState, type ComponentType } from 'react';
import { ActivityIndicator, BackHandler, FlatList, Pressable, RefreshControl, Text, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import {
  Archive, ArrowLeft, ClipboardCheck, FileText, Folder as FolderIcon,
  Inbox, Mail, MailOpen, Plus, Search, Send, ShieldAlert, Star, Trash2,
} from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { Account, Folder, UnifoldClient } from '@unifold/shared';

import { useAuthStore } from '../auth/authStore';
import type { InboxSelection } from '../components/AccountFolderSheet';
import { BrandMark, ProviderAvatar } from '../components/BrandMark';
import { AddressText } from '../components/ui/AddressText';
import { AppButton } from '../components/ui/Primitives';
import { t, type MobileTranslationKey } from '../i18n/mobileI18n';
import { useTheme } from '../theme/ThemeProvider';
import { space } from '../theme/tokens';
import { tabularNums, typeScale } from '../theme/typography';
import { styles } from './MailboxHomeStyles';

export interface MailboxHomeScreenProps {
  client?: UnifoldClient | null;
  selectedAccountId?: string | null;
  onSelectAccount?: (accountId: string | null) => void;
  onOpenInbox: (selection: InboxSelection) => void;
  onOpenApprovals?: () => void;
  onSearch?: (accountId?: string) => void;
  onAddAccount?: () => void;
}

type IconComponent = ComponentType<{ size?: number; color?: string }>;

const ROLE_ICONS: Record<string, IconComponent> = {
  inbox: Inbox, sent: Send, drafts: FileText, starred: Star, archive: Archive, junk: ShieldAlert, trash: Trash2,
};

const COMMON_FOLDERS: { role: string; labelKey: MobileTranslationKey }[] = [
  { role: 'sent', labelKey: 'mail.list.roleSent' },
  { role: 'drafts', labelKey: 'mail.list.roleDrafts' },
  { role: 'archive', labelKey: 'mail.list.roleArchive' },
  { role: 'junk', labelKey: 'mail.list.roleJunk' },
  { role: 'trash', labelKey: 'mail.list.roleTrash' },
];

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

function AccountRow({ account, client, onPress }: { account: Account; client: UnifoldClient | null; onPress: (accountId: string) => void }) {
  const { colors } = useTheme();
  const foldersQuery = useQuery({
    queryKey: ['folders', account.id],
    queryFn: async (): Promise<Folder[]> => (client ? (await client.listFolders(account.id)).folders : []),
    enabled: client !== null,
    staleTime: 30_000,
  });
  const totalUnread = (foldersQuery.data ?? []).reduce((sum, folder) => sum + (folder.unread_count ?? 0), 0);
  const accountName = account.display_name || account.email_address;
  const a11yLabel = totalUnread > 0 ? `${accountName}, ${t('mobile.inbox.unreadCount', { count: totalUnread })}` : accountName;

  return (
    <Pressable
      testID={`home-account-open-${account.id}`}
      accessibilityRole="button"
      accessibilityLabel={a11yLabel}
      onPress={() => onPress(account.id)}
      style={({ pressed }) => [styles.accountCard, styles.accountMain, { backgroundColor: pressed ? colors.surfaceVariant : colors.surface, borderColor: colors.rim }]}
    >
      <ProviderAvatar email={account.email_address} size={32} />
      <View style={styles.accountText}>
        <Text numberOfLines={1} style={[typeScale.titleSmall, { color: colors.text }]}>{accountName}</Text>
        {account.display_name ? <AddressText address={account.email_address} style={[typeScale.labelSmall, { color: colors.textFaint }]} /> : null}
      </View>
      {totalUnread > 0 ? (
        <Text testID={`home-account-unread-${account.id}`} style={[typeScale.labelMedium, tabularNums, { color: colors.accent }]}>
          {totalUnread}
        </Text>
      ) : null}
    </Pressable>
  );
}

function AccountFoldersView({
  account,
  client,
  onBack,
  onOpenInbox,
  onSearch,
}: {
  account: Account;
  client: UnifoldClient | null;
  onBack: () => void;
  onOpenInbox: (selection: InboxSelection) => void;
  onSearch?: (accountId?: string) => void;
}) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const foldersQuery = useQuery({
    queryKey: ['folders', account.id],
    queryFn: async (): Promise<Folder[]> => {
      if (!client) throw new Error('client unavailable');
      return (await client.listFolders(account.id)).folders;
    },
    enabled: client !== null,
    staleTime: 30_000,
  });
  const folders = foldersQuery.data ?? [];
  const accountName = account.display_name || account.email_address;

  return (
    <View testID={`account-folders-screen-${account.id}`} style={[styles.screen, { backgroundColor: colors.background }]}>
      <View style={[styles.appBar, { backgroundColor: colors.surface, paddingTop: insets.top, paddingLeft: insets.left + space.xs, paddingRight: insets.right + space.sm }]}>
        <Pressable
          testID="home-account-back"
          accessibilityRole="button"
          accessibilityLabel={t('mobile.thread.back')}
          onPress={onBack}
          style={({ pressed }) => [styles.iconButton, { opacity: pressed ? 0.7 : 1 }]}
        >
          <ArrowLeft size={20} color={colors.text} />
        </Pressable>
        <View style={styles.accountText}>
          <Text numberOfLines={1} accessibilityRole="header" style={[typeScale.titleMedium, { color: colors.text }]}>{accountName}</Text>
          {account.display_name ? <AddressText address={account.email_address} style={[typeScale.labelSmall, { color: colors.textFaint }]} /> : null}
        </View>
        {onSearch ? (
          <Pressable testID="home-search" accessibilityRole="button" accessibilityLabel={t('mail.search.inputLabel')} onPress={() => onSearch(account.id)} style={({ pressed }) => [styles.iconButton, { opacity: pressed ? 0.7 : 1 }]}>
            <Search size={20} color={colors.text} />
          </Pressable>
        ) : null}
      </View>
      <FlatList
        testID={`account-folders-list-${account.id}`}
        data={folders}
        keyExtractor={(item) => item.id}
        renderItem={({ item: folder }) => {
          const Icon = folderIcon(folder.role);
          const label = folder.display_name || folder.remote_name;
          const a11yLabel = folder.unread_count > 0 ? `${label}, ${t('mobile.inbox.unreadCount', { count: folder.unread_count })}` : label;
          return (
            <Pressable
              testID={`home-folder-${account.id}-${folder.id}`}
              accessibilityRole="button"
              accessibilityLabel={a11yLabel}
              onPress={() => onOpenInbox({ accountId: account.id, folderRole: folder.role, folderId: folder.id, folderName: label })}
              style={({ pressed }) => [styles.folderRow, { backgroundColor: pressed ? colors.surfaceVariant : colors.surface, borderColor: colors.rim }]}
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
        }}
        ListEmptyComponent={
          <View style={styles.emptyState}>
            {foldersQuery.isPending ? (
              <ActivityIndicator color={colors.accent} />
            ) : foldersQuery.isError ? (
              <>
                <Text style={[typeScale.bodySmall, { color: colors.destructive }]}>{t('mobile.home.foldersError')}</Text>
                <AppButton label={t('mail.thread.retry')} variant="outlined" onPress={() => void foldersQuery.refetch()} />
              </>
            ) : (
              <Text style={[typeScale.bodySmall, { color: colors.textFaint }]}>{t('mobile.home.noFolders')}</Text>
            )}
          </View>
        }
        refreshControl={
          <RefreshControl refreshing={foldersQuery.isRefetching} onRefresh={() => void foldersQuery.refetch()} colors={[colors.accent]} tintColor={colors.accent} progressBackgroundColor={colors.surface} />
        }
        contentContainerStyle={[styles.listContent, { paddingBottom: insets.bottom + space.xl }]}
      />
    </View>
  );
}

/** 邮箱首页主屏。 */
export function MailboxHomeScreen({
  client: injected,
  selectedAccountId: controlledAccountId,
  onSelectAccount,
  onOpenInbox,
  onOpenApprovals,
  onSearch,
  onAddAccount,
}: MailboxHomeScreenProps) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const storeClient = useAuthStore((state) => state.client);
  const client = injected === undefined ? storeClient : injected;
  const [internalAccountId, setInternalAccountId] = useState<string | null>(null);
  const selectedAccountId = controlledAccountId !== undefined ? controlledAccountId : internalAccountId;

  const selectAccount = useCallback(
    (accountId: string | null) => {
      if (controlledAccountId === undefined) setInternalAccountId(accountId);
      onSelectAccount?.(accountId);
    },
    [controlledAccountId, onSelectAccount],
  );

  const accountsQuery = useQuery({
    queryKey: ['accounts'],
    queryFn: async (): Promise<Account[]> => (client ? (await client.listAccounts()).accounts : []),
    enabled: client !== null,
  });
  const accounts = accountsQuery.data ?? [];
  const selectedAccount = accounts.find((item) => item.id === selectedAccountId) ?? null;

  useEffect(() => {
    if (!selectedAccount) return undefined;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      selectAccount(null);
      return true;
    });
    return () => sub.remove();
  }, [selectedAccount, selectAccount]);

  if (selectedAccount) {
    return (
      <AccountFoldersView
        account={selectedAccount}
        client={client}
        onBack={() => selectAccount(null)}
        onOpenInbox={onOpenInbox}
        onSearch={onSearch}
      />
    );
  }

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

  const footer = (
    <View testID="home-common-folders" style={styles.commonSection}>
      {COMMON_FOLDERS.map(({ role, labelKey }) => {
        const Icon = folderIcon(role);
        const label = t(labelKey);
        return (
          <Pressable
            key={role}
            testID={`home-common-folder-${role}`}
            accessibilityRole="button"
            accessibilityLabel={label}
            onPress={() => onOpenInbox({ accountId: null, folderRole: role })}
            style={({ pressed }) => [styles.folderRow, { backgroundColor: pressed ? colors.surfaceVariant : colors.surface, borderColor: colors.rim }]}
          >
            <Icon size={18} color={colors.textMuted} />
            <Text numberOfLines={1} style={[typeScale.bodyMedium, styles.folderName, { color: colors.text }]}>{label}</Text>
          </Pressable>
        );
      })}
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
          <Pressable testID="home-search" accessibilityRole="button" accessibilityLabel={t('mail.search.inputLabel')} onPress={() => onSearch()} style={({ pressed }) => [styles.iconButton, { opacity: pressed ? 0.7 : 1 }]}>
            <Search size={20} color={colors.text} />
          </Pressable>
        ) : null}
      </View>

      <FlatList
        testID="home-account-list"
        data={accounts}
        keyExtractor={(item) => item.id}
        ListHeaderComponent={header}
        ListFooterComponent={footer}
        ListEmptyComponent={emptyState}
        renderItem={({ item }) => <AccountRow account={item} client={client} onPress={selectAccount} />}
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
