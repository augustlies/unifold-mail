import { M3ListItem } from './m3/M3ListItem';
import { useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { useTranslation } from 'react-i18next';
import { Archive, ChevronDown, ChevronRight, ChevronUp, FileText, Folder as FolderIcon, GripVertical, Inbox, Send, ShieldAlert, Star, Trash2, type LucideIcon } from 'lucide-react-native';
import type { Account, Folder } from '@unifold/shared';

import { t, type MobileTranslationKey } from '../i18n/mobileI18n';
import { styles } from '../screens/MailboxHomeStyles';
import { useTheme } from '../theme/ThemeProvider';
import { tabularNums, typeScale } from '../theme/typography';
import type { InboxSelection } from './AccountFolderSheet';
import { ProviderAvatar } from './BrandMark';
import { MailboxDirectoryRow } from './MailboxDirectoryRow';
import { AppButton } from './ui/Primitives';

const ROLES = [
  { role: 'inbox', Icon: Inbox, label: 'mail.list.roleInbox' },
  { role: 'sent', Icon: Send, label: 'mail.list.roleSent' },
  { role: 'drafts', Icon: FileText, label: 'mail.list.roleDrafts' },
  { role: 'starred', Icon: Star, label: 'mail.list.roleStarred' },
  { role: 'archive', Icon: Archive, label: 'mail.list.roleArchive' },
  { role: 'junk', Icon: ShieldAlert, label: 'mail.list.roleJunk' },
  { role: 'trash', Icon: Trash2, label: 'mail.list.roleTrash' },
] as const;

interface AccountReorder {
  active: boolean;
  before?: string;
  after?: string;
  start: (pointer: number) => void;
  update: (pointer: number) => void;
  finish: (success: boolean) => void;
  move: (target: string) => void;
}

export interface MailboxAccountCardProps {
  account: Account;
  folders: Folder[];
  defaultExpanded: boolean;
  loading: boolean;
  error: boolean;
  onRetry: () => void;
  reorder?: AccountReorder | undefined;
  onOpenMailbox?: (selection: InboxSelection) => void;
}

/** 邮箱主行和独立折叠按钮；文件夹保持服务端 id，虚拟星标只传角色。 */
export function MailboxAccountCard({ account, folders, defaultExpanded, loading, error, onRetry, onOpenMailbox, reorder }: MailboxAccountCardProps) {
  useTranslation();
  const { m3Colors: colors } = useTheme();
  const reorderRef = useRef(reorder);
  reorderRef.current = reorder;
  const pan = useMemo(() => Gesture.Pan().withTestId(`home-account-pan-${account.id}`).activateAfterLongPress(450).maxPointers(1).runOnJS(true)
    .onStart(({ absoluteY }) => reorderRef.current?.start(absoluteY))
    .onUpdate(({ absoluteY }) => reorderRef.current?.update(absoluteY))
    .onFinalize((_event, success) => reorderRef.current?.finish(success)), [account.id]);
  const name = account.display_name || account.email_address;
  const [expanded, setExpanded] = useState(defaultExpanded);
  const unread = folders.filter((folder) => folder.role === 'inbox').reduce((sum, folder) => sum + folder.unread_count, 0);
  type FolderRow = { role: string; Icon: LucideIcon; label?: MobileTranslationKey; folder?: Folder };
  const rows: FolderRow[] = [
    ...ROLES.flatMap<FolderRow>(({ role, Icon, label }) => {
      const matches = folders.filter((folder) => folder.role === role);
      return matches.length ? matches.map((folder) => ({ role, Icon, label, folder }))
        : role === 'starred' ? [{ role, Icon, label, folder: undefined }] : [];
    }),
    ...folders.filter((folder) => !ROLES.some(({ role }) => role === folder.role))
      .map((folder) => ({ role: folder.role || 'custom', Icon: FolderIcon, label: undefined, folder })),
  ];
  const ToggleIcon = expanded ? ChevronUp : ChevronDown;
  return (
    <View style={[styles.accountCard, { backgroundColor: colors.surface, borderColor: reorder?.active ? colors.primary : colors.outlineVariant }]}>
      <View style={styles.accountHeader}>
        {reorder ? <GestureDetector gesture={pan}>
          <View testID={`home-account-reorder-${account.id}`} collapsable={false} accessible accessibilityRole="button"
            accessibilityLabel={t('mobile.home.orderAccount', { name })}
            accessibilityHint={t('mobile.home.orderHint')}
            accessibilityState={{ selected: reorder.active }}
            accessibilityActions={[
              ...(reorder.before ? [{ name: 'moveUp', label: t('mobile.home.orderUp') }] : []),
              ...(reorder.after ? [{ name: 'moveDown', label: t('mobile.home.orderDown') }] : []),
            ]}
            onAccessibilityAction={({ nativeEvent }) => {
              const target = nativeEvent.actionName === 'moveUp' ? reorder.before
                : nativeEvent.actionName === 'moveDown' ? reorder.after : undefined;
              if (target) reorder.move(target);
            }}
            style={[styles.iconButton, { backgroundColor: reorder.active ? colors.primaryContainer : colors.surface }]}>
            <GripVertical size={18} color={reorder.active ? colors.primary : colors.onSurfaceVariant} />
          </View>
        </GestureDetector> : null}
        <Pressable testID={`home-account-${account.id}`} accessibilityRole="button"
          accessibilityLabel={account.display_name || account.email_address}
          onPress={() => onOpenMailbox?.({ accountId: account.id, folderRole: 'inbox' })} style={{ flex: 1 }} android_ripple={{ color: colors.onSurface + '1F', foreground: true }}>
          <MailboxDirectoryRow headline={name} selected={reorder?.active} address={account.display_name ? account.email_address : undefined}
            leading={<ProviderAvatar email={account.email_address} size={40} />} trailing={unread > 0 && <Text style={{ color: colors.onSurfaceVariant }}>{unread}</Text>} />
        </Pressable>
        <Pressable testID={`home-account-toggle-${account.id}`} accessibilityRole="button"
          accessibilityLabel={t(expanded ? 'mobile.home.collapseAccount' : 'mobile.home.expandAccount', { name: account.display_name || account.email_address })}
          accessibilityState={{ expanded }} onPress={() => setExpanded(!expanded)} style={({ pressed }) => [styles.iconButton, { backgroundColor: pressed ? colors.surfaceContainerHighest : colors.surface }]}>
          <ToggleIcon size={20} color={colors.onSurfaceVariant} />
        </Pressable>
      </View>
      {expanded ? <View style={styles.folderTree}>
        {loading ? <ActivityIndicator testID={`home-folders-loading-${account.id}`} color={colors.primary} /> : null}
        {error ? <View style={styles.state}>
          <Text style={[typeScale.bodySmall, { color: colors.onSurfaceVariant }]}>{t('mobile.home.foldersError')}</Text>
          <AppButton testID={`home-folders-retry-${account.id}`} label={t('mail.thread.retry')} onPress={onRetry} variant="outlined" />
        </View> : rows.map(({ role, Icon, label, folder }) => {
          const standard = ROLES.some((item) => item.role === role);
          const name = label ? t(label) : folder?.display_name || folder?.remote_name || '';
          return <Pressable key={folder?.id ?? role} testID={standard ? `home-folder-${account.id}-${role}` : `home-folder-${folder?.id}`}
            accessibilityRole="button" accessibilityLabel={name} android_ripple={{ color: colors.onSurface + '1F', foreground: true }}
            onPress={() => onOpenMailbox?.({ accountId: account.id, folderRole: role,
              ...(folder ? { folderId: folder.id, folderName: name } : {}) })}>
            <M3ListItem headline={name} leading={<Icon size={20} color={colors.onSurfaceVariant} />}
              divider dividerInset={72} trailing={<>
                {folder && folder.unread_count > 0 ? <Text style={[typeScale.labelMedium, tabularNums, { color: colors.onSurfaceVariant }]}>{folder.unread_count}</Text> : null}
                <ChevronRight size={16} color={colors.onSurfaceVariant} />
              </>} />
          </Pressable>;
        })}
      </View> : null}
    </View>
  );
}
