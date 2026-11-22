/**
 * 归一（Unifold）安卓邮箱与文件夹切换面板（Material 3 底部面板）。
 *
 * 上面选「所有收件箱」还是某个具体邮箱（品牌头像 + 未读数），选中单邮箱后下面列出它的
 * 文件夹（收件箱/已发送/草稿/星标/归档/垃圾/废纸篓）。文件夹复用 `@unifold/shared` 的
 * `listFolders`（每邮箱一条，面板打开时才拉，30 秒内走缓存），未读数取文件夹自带的
 * `unread_count`，不额外造接口。系统返回键与点遮罩都能收起（`Modal.onRequestClose`），
 * 每行 ≥48dp；选中项用 `accentSoft` 底色 + 强调色文字，不只靠颜色区分。
 */
import { useState, type ComponentType, type ReactNode } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useQueries } from '@tanstack/react-query';
import { ChevronDown, ChevronUp, Archive, FileText, Folder as FolderIcon, Inbox, Send, ShieldAlert, Star, Trash2, X } from 'lucide-react-native';

import type { Account, Folder, ListMessagesParams, UnifoldClient } from '@unifold/shared';

import { t, type MobileTranslationKey } from '../i18n/mobileI18n';
import { useTheme } from '../theme/ThemeProvider';
import { MIN_TOUCH_SIZE, radius, space } from '../theme/tokens';
import { tabularNums, typeScale } from '../theme/typography';
import { ProviderAvatar } from './BrandMark';
import { AddressText } from './ui/AddressText';
import { SheetScrim, SheetSurface } from './ui/Surfaces';

/** 智能分类（后端只认这四类，`other` 不开放筛选）。 */
export type SmartCategory = NonNullable<ListMessagesParams['category']>;

/** 当前视图：邮箱 + 文件夹（位置）与智能分类（标签）分开表达。 */
export interface InboxSelection {
  /** `null` 表示「所有收件箱」聚合视图。 */
  accountId: string | null;
  folderRole: string;
  folderId?: string;
  folderName?: string;
  unreadOnly?: boolean;
  category?: SmartCategory;
}

export interface AccountFolderSheetProps {
  visible: boolean;
  onClose: () => void;
  accounts: Account[];
  client: UnifoldClient | null;
  selection: InboxSelection;
  onSelect: (selection: InboxSelection) => void;
}

type IconComponent = ComponentType<{ size?: number; color?: string }>;

/** 文件夹行顺序与图标；`starred` 是虚拟文件夹（后端按 `is_starred` 过滤）。 */
const ROLE_ITEMS: { role: string; labelKey: MobileTranslationKey; Icon: IconComponent }[] = [
  { role: 'inbox', labelKey: 'mail.list.roleInbox', Icon: Inbox },
  { role: 'sent', labelKey: 'mail.list.roleSent', Icon: Send },
  { role: 'drafts', labelKey: 'mail.list.roleDrafts', Icon: FileText },
  { role: 'starred', labelKey: 'mail.list.roleStarred', Icon: Star },
  { role: 'archive', labelKey: 'mail.list.roleArchive', Icon: Archive },
  { role: 'junk', labelKey: 'mail.list.roleJunk', Icon: ShieldAlert },
  { role: 'trash', labelKey: 'mail.list.roleTrash', Icon: Trash2 },
];

const ROLE_LABEL_KEYS: Record<string, MobileTranslationKey> = Object.fromEntries(ROLE_ITEMS.map(({ role, labelKey }) => [role, labelKey]));

interface SheetRowProps {
  icon?: ReactNode;
  avatarEmail?: string;
  label: string;
  sublabel?: string;
  count?: number;
  selected: boolean;
  onPress: () => void;
  testID: string;
}

function SheetRow({ icon, avatarEmail, label, sublabel, count, selected, onPress, testID }: SheetRowProps) {
  const { colors } = useTheme();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={count ? `${label}, ${t('mobile.inbox.unreadCount', { count })}` : label}
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        { backgroundColor: selected ? colors.accentSoft : pressed ? colors.surfaceVariant : 'transparent' },
      ]}
    >
      {avatarEmail ? <ProviderAvatar email={avatarEmail} size={28} /> : icon}
      <View style={styles.rowText}>
        <Text
          numberOfLines={1}
          style={[typeScale.bodyLarge, { color: selected ? colors.accent : colors.text, fontWeight: selected ? '600' : '400' }]}
        >
          {label}
        </Text>
        {sublabel ? <AddressText address={sublabel} style={[typeScale.labelSmall, { color: colors.textFaint }]} /> : null}
      </View>
      {count ? (
        <Text style={[typeScale.labelMedium, tabularNums, { color: selected ? colors.accent : colors.textMuted }]}>{count}</Text>
      ) : null}
    </Pressable>
  );
}

/** 邮箱与文件夹切换面板本体。 */
export function AccountFolderSheet({ visible, onClose, accounts, client, selection, onSelect }: AccountFolderSheetProps) {
  const { colors, reduceMotion } = useTheme();
  const [expandedAccounts, setExpandedAccounts] = useState<Record<string, boolean>>({});
  const isExpanded = (id: string) => expandedAccounts[id] ?? (accounts.length === 1 || selection.accountId === id);
  const folderQueries = useQueries({
    queries: accounts.map((account) => ({
      queryKey: ['folders', account.id],
      queryFn: async (): Promise<Folder[]> => {
        if (!client) throw new Error('client unavailable');
        const payload = await client.listFolders(account.id);
        return payload.folders;
      },
      enabled: visible && client !== null,
      staleTime: 30_000,
    })),
  });
  const unreadByAccount: Record<string, number> = {};
  accounts.forEach((account, index) => {
    const inbox = folderQueries[index]?.data?.find((folder) => folder.role === 'inbox');
    if (inbox) unreadByAccount[account.id] = inbox.unread_count;
  });
  const totalUnread = Object.values(unreadByAccount).reduce((sum, count) => sum + count, 0);
  const selectedAccount = accounts.find((account) => account.id === selection.accountId);
  const selectedFolder = selection.folderName || t(ROLE_LABEL_KEYS[selection.folderRole] ?? 'mail.list.roleInbox');
  const rangeTitle = selectedAccount
    ? `${selectedAccount.display_name || selectedAccount.email_address} · ${selectedFolder}`
    : selection.unreadOnly ? t('mobile.home.unread') : selection.folderRole === 'inbox' ? t('mail.sidebar.viewInbox') : selectedFolder;
  const pick = (next: InboxSelection) => {
    onSelect(next);
    onClose();
  };

  return (
    <Modal visible={visible} transparent animationType={reduceMotion ? 'none' : 'slide'} statusBarTranslucent onRequestClose={onClose}>
      <View style={styles.root}>
        <SheetScrim testID="account-sheet-scrim" accessibilityLabel={t('mobile.inbox.close')} onPress={onClose} />
        {/* 面板内容区是不透明瓷面：磨砂感只靠顶部釉边 + float 投影 + 遮罩，底下的信件标题不透字。 */}
        <SheetSurface testID="account-sheet" maxHeight="80%">
          <View style={[styles.handle, { backgroundColor: colors.outline }]} />
          <View style={styles.header}>
            <Text accessibilityRole="header" style={[typeScale.titleMedium, { color: colors.text }]}>
              {rangeTitle}
            </Text>
            <Pressable testID="account-sheet-close" accessibilityRole="button" accessibilityLabel={t('mobile.inbox.close')} onPress={onClose} style={styles.closeButton}>
              <X size={20} color={colors.textMuted} />
            </Pressable>
          </View>
          <ScrollView contentContainerStyle={styles.list}>
            <SheetRow
              testID="account-sheet-all"
              icon={<Inbox size={20} color={selection.accountId === null ? colors.accent : colors.textMuted} />}
              label={t('mail.sidebar.viewInbox')}
              count={accounts.length > 0 ? totalUnread : undefined}
              selected={selection.accountId === null}
              onPress={() => pick({ accountId: null, folderRole: 'inbox' })}
            />
            <Text style={[styles.section, typeScale.labelMedium, { color: colors.textFaint }]}>{t('mail.mobile.mailboxes')}</Text>
            {accounts.map((account, index) => {
              const folders = folderQueries[index]?.data ?? [];
              return (
                <View key={account.id}>
                  <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                  <View style={{ flex: 1 }}>
                  <SheetRow
                    testID={`account-sheet-account-${account.id}`}
                    avatarEmail={account.email_address}
                    label={account.display_name || account.email_address}
                    sublabel={account.display_name ? account.email_address : undefined}
                    count={unreadByAccount[account.id]}
                    selected={selection.accountId === account.id && selection.folderRole === 'inbox' && !selection.category}
                    onPress={() => pick({ accountId: account.id, folderRole: 'inbox' })}
                  />
                  </View>
                  <Pressable testID={`account-sheet-toggle-${account.id}`} accessibilityRole="button"
                    accessibilityState={{ expanded: isExpanded(account.id) }}
                    accessibilityLabel={t(isExpanded(account.id) ? 'mobile.home.collapseAccount' : 'mobile.home.expandAccount', { name: account.display_name || account.email_address })}
                    onPress={() => setExpandedAccounts((prev) => ({ ...prev, [account.id]: !isExpanded(account.id) }))}
                    style={({ pressed }) => [styles.closeButton, { backgroundColor: pressed ? colors.surfaceVariant : 'transparent' }]}>
                    {isExpanded(account.id) ? <ChevronUp size={20} color={colors.textMuted} /> : <ChevronDown size={20} color={colors.textMuted} />}
                  </Pressable>
                  </View>
                  {isExpanded(account.id) ? <View style={{ marginLeft: 24 }}>
                  {ROLE_ITEMS.map(({ role, labelKey, Icon }) => {
                    const folder = folders.find((item) => item.role === role);
                    if (role !== 'starred' && !folder) return null;
                    const active = selection.accountId === account.id && selection.folderRole === role && !selection.category && (!folder || !selection.folderId || selection.folderId === folder.id);
                    return (
                      <SheetRow
                        key={`${account.id}-${role}`}
                        testID={`account-sheet-folder-${account.id}-${role}`}
                        icon={<Icon size={20} color={active ? colors.accent : colors.textMuted} />}
                        label={folder?.display_name || t(labelKey)}
                        count={folder?.unread_count}
                        selected={active}
                        onPress={() => pick({ accountId: account.id, folderRole: role, folderId: folder?.id, folderName: folder?.display_name })}
                      />
                    );
                  })}
                  {folderQueries[index]?.isPending ? <View style={styles.queryState}><ActivityIndicator color={colors.accent} /><Text style={[typeScale.bodySmall, { color: colors.textMuted }]}>{t('mobile.home.foldersLoading')}</Text></View> : null}
                  {folderQueries[index]?.isError ? <View style={styles.queryState}><Text style={[typeScale.bodySmall, { color: colors.destructive }]}>{t('mobile.home.foldersError')}</Text><Pressable testID={`account-folder-retry-${account.id}`} accessibilityRole="button" onPress={() => void folderQueries[index]?.refetch()} style={styles.retry}><Text style={[typeScale.labelLarge, { color: colors.accent }]}>{t('mobile.inbox.retry')}</Text></Pressable></View> : null}
                  {folders.filter((folder) => !ROLE_ITEMS.some((item) => item.role === folder.role)).map((folder) => {
                    const active = selection.accountId === account.id && selection.folderId === folder.id && !selection.category;
                    return (
                      <SheetRow
                        key={folder.id}
                        testID={`account-sheet-folder-${folder.id}`}
                        icon={<FolderIcon size={20} color={active ? colors.accent : colors.textMuted} />}
                        label={folder.display_name}
                        count={folder.unread_count}
                        selected={active}
                        onPress={() => pick({ accountId: account.id, folderRole: folder.role, folderId: folder.id, folderName: folder.display_name })}
                      />
                    );
                  })}
                  </View> : null}
                </View>
              );
            })}
          </ScrollView>
        </SheetSurface>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: 'flex-end' },
  handle: { alignSelf: 'center', width: 32, height: 4, borderRadius: 2 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingLeft: space.lg, paddingRight: space.sm, paddingTop: space.sm },
  closeButton: { width: MIN_TOUCH_SIZE, height: MIN_TOUCH_SIZE, alignItems: 'center', justifyContent: 'center', borderRadius: radius.control },
  list: { paddingHorizontal: space.sm, paddingBottom: space.sm },
  row: { minHeight: MIN_TOUCH_SIZE, flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.md, paddingVertical: space.sm, borderRadius: radius.control },
  rowText: { flex: 1, gap: 2 },
  section: { paddingHorizontal: space.md, paddingTop: space.md, paddingBottom: space.xs },
  queryState: { minHeight: MIN_TOUCH_SIZE, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.sm },
  retry: { minHeight: MIN_TOUCH_SIZE, justifyContent: 'center', paddingHorizontal: space.md },
});
