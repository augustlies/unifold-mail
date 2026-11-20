import { useState, type ReactNode, type RefObject } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Archive, Check, FolderInput, Mail, MailOpen, Star, Trash2, X } from 'lucide-react-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { Account, BatchActionType, Folder, MessageSummary, UnifoldClient } from '@unifold/shared';

import { applyMailAction } from '../hooks/mailActions';
import { showSnackbar } from '../components/SnackbarHost';
import { AppButton } from '../components/ui/Primitives';
import { DialogSurface, SheetScrim, SheetSurface } from '../components/ui/Surfaces';
import { t } from '../i18n/mobileI18n';
import { useOnlineStatus } from '../offline/useNetworkStatus';
import { useTheme } from '../theme/ThemeProvider';
import { MIN_TOUCH_SIZE, radius, space } from '../theme/tokens';
import { typeScale } from '../theme/typography';

export interface InboxBatchBarProps {
  selected: MessageSummary[];
  selectionFolderRole: string;
  client: UnifoldClient | null;
  accounts: Account[];
  writeLock: RefObject<boolean>;
  onChange: (selected: MessageSummary[]) => void;
}

function groupsOf(rows: MessageSummary[]): Map<string, MessageSummary[]> {
  const groups = new Map<string, MessageSummary[]>();
  rows.forEach((row) => groups.set(row.account_id, [...(groups.get(row.account_id) ?? []), row]));
  return groups;
}

function BatchButton({ id, label, disabled, onPress, children }: {
  id: string; label: string; disabled: boolean; onPress: () => void; children: ReactNode;
}) {
  const { colors } = useTheme();
  return (
    <Pressable testID={id} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled }} disabled={disabled} onPress={onPress}
      style={({ pressed }) => [styles.action, { backgroundColor: pressed ? colors.surfaceVariant : colors.surface, opacity: disabled ? 0.38 : 1 }]}>
      {children}
      <Text numberOfLines={1} style={[typeScale.labelSmall, { color: colors.text }]}>{label}</Text>
    </Pressable>
  );
}

/** Selection actions are always scoped to the explicitly selected loaded rows. */
export function InboxBatchBar({ selected, selectionFolderRole, client, accounts, writeLock, onChange }: InboxBatchBarProps) {
  const { colors, reduceMotion } = useTheme();
  const cache = useQueryClient();
  const online = useOnlineStatus();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [moveOpen, setMoveOpen] = useState(false);
  const [moveAccount, setMoveAccount] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const accountGroups = groupsOf(selected);
  const accountIds = [...accountGroups.keys()];
  const folderQuery = useQuery({
    queryKey: ['folders', moveAccount],
    queryFn: async (): Promise<Folder[]> => client ? (await client.listFolders(moveAccount)).folders : [],
    enabled: Boolean(client && moveOpen && moveAccount), staleTime: 30_000,
  });
  const disabled = !online || busy || selected.length === 0;
  const labelFor = (id: string) => accounts.find((item) => item.id === id)?.display_name || accounts.find((item) => item.id === id)?.email_address || id;

  async function run(action: BatchActionType, rows = selected, folderId?: string): Promise<boolean> {
    if (!client || !online || writeLock.current || !rows.length || (action === 'delete_permanently' && selectionFolderRole !== 'trash')) return false;
    writeLock.current = true; setBusy(true); setFailed(false);
    const succeeded = new Set<string>();
    try {
      for (const [accountId, group] of groupsOf(rows)) {
        const result = await applyMailAction(cache, client, group.map((row) => row.id), action, folderId);
        if (result === true) succeeded.add(accountId);
      }
      const remaining = selected.filter((row) => !succeeded.has(row.account_id));
      onChange(remaining);
      const complete = rows.every((row) => succeeded.has(row.account_id));
      setFailed(!complete);
      if (!remaining.length && action === 'delete_permanently') setConfirmDelete(false);
      return complete;
    } finally { writeLock.current = false; setBusy(false); }
  }

  async function restore() {
    if (!client || !online || writeLock.current) return;
    writeLock.current = true; setBusy(true); setFailed(false);
    const restored = new Set<string>();
    try {
      for (const [accountId, group] of accountGroups) {
        try {
          const folders = (await client.listFolders(accountId)).folders;
          const inbox = folders.find((folder) => folder.role === 'inbox' && folder.account_id === accountId);
          if (!inbox) continue;
          if (await applyMailAction(cache, client, group.map((row) => row.id), 'move', inbox.id) === true) restored.add(accountId);
        } catch { /* Leave this mailbox selected so the same action can be retried. */ }
      }
      const remaining = selected.filter((row) => !restored.has(row.account_id));
      onChange(remaining); setFailed(remaining.length > 0);
    } finally { writeLock.current = false; setBusy(false); }
  }

  async function moveTo(folder: Folder) {
    if (folder.account_id !== moveAccount) return;
    const rows = selected.filter((row) => row.account_id === moveAccount);
    if (!await run('move', rows, folder.id)) return;
    const nextAccount = [...groupsOf(selected.filter((row) => row.account_id !== moveAccount)).keys()][0];
    if (nextAccount) setMoveAccount(nextAccount);
    else setMoveOpen(false);
  }

  function toggleRead() { void run(selected.some((row) => !row.is_read) ? 'mark_read' : 'mark_unread'); }
  function toggleStar() { void run(selected.some((row) => !row.is_starred) ? 'star' : 'unstar'); }
  const currentTrash = selectionFolderRole === 'trash';
  const currentArchive = selectionFolderRole === 'archive';

  const closeMove = () => { if (!writeLock.current) setMoveOpen(false); };
  const closeDelete = () => { if (!writeLock.current) setConfirmDelete(false); };
  const error = failed ? <Text testID="batch-action-error" accessibilityLiveRegion="polite" style={[typeScale.bodySmall, { color: colors.destructive, paddingHorizontal: space.md }]}>{t('mobile.inbox.batchFailed')}</Text> : null;

  return (
    <View testID="inbox-batch-bar" style={[styles.root, { backgroundColor: colors.surface, borderColor: colors.outline, paddingBottom: space.xs }]}>
      <View style={styles.header}>
        <Text accessibilityLiveRegion="polite" style={[typeScale.labelLarge, styles.count, { color: colors.text }]}>{t('mobile.inbox.selectedCount', { count: selected.length })}</Text>
        {accountIds.length > 1 ? <Text style={[typeScale.labelSmall, styles.scopeHint, { color: colors.textMuted }]}>{t('mobile.inbox.movePerMailbox')}</Text> : null}
        <Pressable testID="batch-selection-exit" accessibilityRole="button" accessibilityLabel={t('mobile.inbox.exitSelection')} disabled={busy} onPress={() => { if (!writeLock.current) onChange([]); }} style={styles.close}>
          <X size={20} color={colors.text} />
        </Pressable>
      </View>
      {!moveOpen && !confirmDelete ? error : null}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.actions}>
        <BatchButton id="batch-read" label={t(selected.some((row) => !row.is_read) ? 'mail.toolbar.markRead' : 'mail.toolbar.markUnread')} disabled={disabled} onPress={toggleRead}>
          {selected.some((row) => !row.is_read) ? <MailOpen size={18} color={colors.text} /> : <Mail size={18} color={colors.text} />}
        </BatchButton>
        <BatchButton id="batch-star" label={t(selected.some((row) => !row.is_starred) ? 'mail.toolbar.star' : 'mail.toolbar.unstar')} disabled={disabled} onPress={toggleStar}>
          <Star size={18} color={colors.warning} />
        </BatchButton>
        {currentTrash ? (
          <>
            <BatchButton id="batch-restore" label={t('mobile.inbox.restore')} disabled={disabled} onPress={() => void restore()}><Check size={18} color={colors.accent} /></BatchButton>
            <BatchButton id="batch-delete-permanently" label={failed ? t('mobile.inbox.retry') : t('mobile.inbox.deletePermanently')} disabled={disabled} onPress={() => setConfirmDelete(true)}><Trash2 size={18} color={colors.destructive} /></BatchButton>
          </>
        ) : (
          <>
            {!currentArchive ? <BatchButton id="batch-archive" label={failed ? t('mobile.inbox.retry') : t('mail.toolbar.archive')} disabled={disabled} onPress={() => void run('archive')}><Archive size={18} color={colors.accent} /></BatchButton> : null}
            <BatchButton id="batch-trash" label={failed ? t('mobile.inbox.retry') : t('mail.toolbar.trash')} disabled={disabled} onPress={() => void run('trash')}><Trash2 size={18} color={colors.destructive} /></BatchButton>
          </>
        )}
        <BatchButton id="batch-move" label={failed ? t('mobile.inbox.retry') : t('mobile.inbox.move')} disabled={disabled} onPress={() => { setMoveAccount(accountIds[0] ?? ''); setMoveOpen(true); }}>
          <FolderInput size={18} color={colors.text} />
        </BatchButton>
      </ScrollView>

      <Modal visible={moveOpen} transparent animationType={reduceMotion ? 'none' : 'slide'} statusBarTranslucent onRequestClose={closeMove}>
        <View style={styles.modalRoot}>
          <SheetScrim accessibilityLabel={t('mobile.inbox.close')} onPress={closeMove} />
          <SheetSurface testID="batch-move-sheet" style={styles.sheet}>
            <Text accessibilityRole="header" style={[typeScale.titleMedium, { color: colors.text }]}>{t('mobile.inbox.moveTitle')}</Text>
            {accountIds.length > 1 ? <Text style={[typeScale.bodySmall, { color: colors.textMuted }]}>{t('mobile.inbox.movePerMailbox')}</Text> : null}
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.accounts}>
              {accountIds.map((id) => (
                <Pressable key={id} testID={`batch-move-account-${id}`} accessibilityRole="button" accessibilityState={{ selected: moveAccount === id, disabled: busy }} disabled={busy} onPress={() => { if (!writeLock.current) { setMoveAccount(id); setFailed(false); } }} style={[styles.accountChip, { borderColor: moveAccount === id ? colors.accent : colors.outline }]}>
                  <Text style={[typeScale.labelMedium, { color: moveAccount === id ? colors.accent : colors.text }]}>{labelFor(id)}</Text>
                </Pressable>
              ))}
            </ScrollView>
            {folderQuery.isPending ? <ActivityIndicator color={colors.accent} /> : folderQuery.isError ? (
              <View style={styles.folderError}><Text style={[typeScale.bodyMedium, { color: colors.textMuted }]}>{t('mobile.inbox.foldersError')}</Text><AppButton label={t('mobile.inbox.retry')} variant="outlined" onPress={() => void folderQuery.refetch()} /></View>
            ) : <ScrollView style={styles.folderList}>
              {(folderQuery.data ?? []).filter((folder) => folder.account_id === moveAccount).map((folder) => (
                <Pressable key={folder.id} testID={`batch-move-folder-${folder.id}`} accessibilityRole="button" disabled={busy || !online} onPress={() => void moveTo(folder)} style={[styles.folderRow, { borderBottomColor: colors.outline, opacity: disabled ? 0.38 : 1 }]}>
                  <Text style={[typeScale.bodyLarge, { color: colors.text }]}>{folder.display_name}</Text>
                  {busy ? <ActivityIndicator color={colors.accent} /> : <Check size={18} color={colors.accent} />}
                </Pressable>
              ))}
            </ScrollView>}
            {error}
            <AppButton label={t('mobile.inbox.close')} variant="text" disabled={busy} onPress={closeMove} />
          </SheetSurface>
        </View>
      </Modal>

      <Modal visible={confirmDelete} transparent animationType={reduceMotion ? 'none' : 'fade'} statusBarTranslucent onRequestClose={closeDelete}>
        <View style={styles.dialogRoot}>
          <SheetScrim accessibilityLabel={t('mobile.inbox.close')} onPress={closeDelete} />
          <DialogSurface testID="batch-delete-confirm" style={styles.dialog}>
            <Text accessibilityRole="header" style={[typeScale.titleMedium, { color: colors.text }]}>{t('mobile.inbox.deleteConfirmTitle')}</Text>
            <Text style={[typeScale.bodyMedium, { color: colors.textMuted }]}>{t('mobile.inbox.deleteConfirmBody', { count: selected.length })}</Text>
            {error}
            <View style={styles.dialogActions}>
              <AppButton label={t('mobile.inbox.close')} variant="text" disabled={busy} onPress={closeDelete} />
              <AppButton testID="batch-delete-confirm-button" label={t('mobile.inbox.deletePermanently')} variant="destructive" loading={busy} disabled={!online} onPress={() => void run('delete_permanently')} />
            </View>
          </DialogSurface>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { position: 'absolute', left: 0, right: 0, bottom: 0, borderTopWidth: StyleSheet.hairlineWidth },
  header: { minHeight: MIN_TOUCH_SIZE, flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.md },
  count: { flexShrink: 0 },
  scopeHint: { flex: 1 },
  close: { width: MIN_TOUCH_SIZE, height: MIN_TOUCH_SIZE, alignItems: 'center', justifyContent: 'center' },
  actions: { gap: space.xs, paddingHorizontal: space.sm },
  action: { minWidth: 64, minHeight: MIN_TOUCH_SIZE, alignItems: 'center', justifyContent: 'center', gap: 2, paddingHorizontal: space.xs, borderRadius: radius.control },
  modalRoot: { flex: 1, justifyContent: 'flex-end' },
  sheet: { gap: space.md, padding: space.lg, maxHeight: '80%' },
  accounts: { gap: space.sm },
  accountChip: { minHeight: MIN_TOUCH_SIZE, justifyContent: 'center', paddingHorizontal: space.md, borderWidth: 1, borderRadius: radius.pill },
  folderList: { maxHeight: 360 },
  folderError: { alignItems: 'center', gap: space.sm, padding: space.md },
  folderRow: { minHeight: MIN_TOUCH_SIZE, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderBottomWidth: StyleSheet.hairlineWidth },
  dialogRoot: { flex: 1, justifyContent: 'center', padding: space.xl },
  dialog: { width: '100%', maxWidth: 420, gap: space.md, padding: space.xl },
  dialogActions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: space.sm },
});
