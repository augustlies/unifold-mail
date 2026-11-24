import { M3FilterChip } from '../components/m3/M3FilterChip';
import { M3Button } from '../components/m3/M3Button';
import { M3Dialog } from '../components/m3/M3Dialog';
import { onlineManager, useQuery } from '@tanstack/react-query';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRef, useState } from 'react';
import { ArrowLeft, Trash2 } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Account, Draft, UnifoldClient } from '@unifold/shared';

import { useAuthStore } from '../auth/authStore';
import { AddressText } from '../components/ui/AddressText';
import { t } from '../i18n/mobileI18n';
import { useOnlineStatus } from '../offline/useNetworkStatus';
import { useTheme } from '../theme/ThemeProvider';
import { MIN_TOUCH_SIZE, radius, space } from '../theme/tokens';
import { typeScale } from '../theme/typography';

export interface DraftsScreenProps {
  client?: UnifoldClient | null;
  onBack: () => void;
  onEdit: (id: string) => void;
}

/** App-saved drafts, kept separate from IMAP's remote Drafts folder. */
export function DraftsScreen({ client: injected, onBack, onEdit }: DraftsScreenProps) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const storedClient = useAuthStore((state) => state.client);
  const client = injected === undefined ? storedClient : injected;
  const [accountId, setAccountId] = useState('');
  const online = useOnlineStatus();
  const deleteBusy = useRef(false);
  const [deleteError, setDeleteError] = useState(false);
  const [deletedIds, setDeletedIds] = useState<Set<string>>(() => new Set());
  const [deleting, setDeleting] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Draft | null>(null);
  const query = useQuery({ queryKey: ['app-drafts'], enabled: Boolean(client), queryFn: () => client!.listDrafts() });
  const accounts = useQuery({ queryKey: ['accounts'], enabled: Boolean(client), queryFn: async () => (await client!.listAccounts()).accounts });
  const drafts = (query.data?.drafts ?? []).filter((draft) => !deletedIds.has(draft.id) && (!accountId || draft.account_id === accountId));
  const confirmDelete = (draft: Draft) => setDeleteTarget(draft);
  const deleteConfirmed = () => {
    const draft = deleteTarget;
    setDeleteTarget(null);
    if (!draft) return;
      if (!client || !onlineManager.isOnline() || deleteBusy.current) return;
      deleteBusy.current = true;
      setDeleting(draft.id);
      setDeleteError(false);
      void (async () => {
        try {
          await client.deleteDraft(draft.id);
          // Keep stale list responses from resurrecting a confirmed deletion.
          setDeletedIds((ids) => new Set(ids).add(draft.id));
          await query.refetch();
        } catch {
          setDeleteError(true);
        } finally {
          deleteBusy.current = false;
          setDeleting(null);
        }
      })();
  };
  return <View testID="app-drafts-screen" style={[styles.screen, { backgroundColor: colors.background, paddingLeft: insets.left, paddingRight: insets.right }]}>
    <View style={[styles.header, { backgroundColor: colors.surface, borderBottomColor: colors.outline, paddingTop: space.sm + insets.top }]}>
      <Pressable testID="drafts-back" accessibilityRole="button" accessibilityLabel={t('mobile.thread.back')} onPress={onBack} style={styles.back}><ArrowLeft color={colors.text} size={20} /></Pressable>
      <View style={styles.heading}><Text accessibilityRole="header" style={[typeScale.titleLarge, { color: colors.text }]}>{t('mobile.compose.draftsTitle')}</Text><Text style={[typeScale.bodySmall, { color: colors.textMuted }]}>{t('mobile.compose.draftsDescription')}</Text></View>
    </View>
    <ScrollView horizontal style={styles.filters} contentContainerStyle={styles.filterRow}>
      <M3FilterChip label={t('mobile.compose.allAccounts')} selected={!accountId} onPress={() => setAccountId('')} />
      {(accounts.data ?? []).map((account: Account) => <M3FilterChip key={account.id} label={account.display_name || account.email_address} selected={accountId === account.id} onPress={() => setAccountId(account.id)} />)}
    </ScrollView>
    {!online && <Text accessibilityRole="alert" style={[styles.state, { color: colors.textMuted }]}>{t('mobile.offline.writeHint')}</Text>}
    {deleteError && <Text accessibilityRole="alert" style={[styles.state, { color: colors.destructive }]}>{t('mobile.compose.deleteFailed')}</Text>}
    {query.isPending ? <Text style={[styles.state, { color: colors.textMuted }]}>{t('mobile.compose.loadingDrafts')}</Text> : query.isError ? <View style={styles.state}><Text style={{ color: colors.destructive }}>{t('mobile.compose.draftsFailed')}</Text><M3Button label={t('mail.thread.retry')} onPress={() => void query.refetch()} /></View> : drafts.length === 0 ? <Text style={[styles.state, { color: colors.textMuted }]}>{t('mobile.compose.noDrafts')}</Text> : <ScrollView contentContainerStyle={[styles.list, { paddingBottom: space.md + insets.bottom }]}>{drafts.map((draft) => {
      const account = accounts.data?.find((item: Account) => item.id === draft.account_id);
      return <View key={draft.id} style={[styles.row, { backgroundColor: colors.surface, borderColor: colors.rim }]}><Pressable testID={`draft-open-${draft.id}`} accessibilityRole="button" onPress={() => onEdit(draft.id)} style={styles.content}><Text numberOfLines={1} style={[typeScale.titleSmall, { color: colors.text }]}>{draft.subject || t('mobile.compose.untitledDraft')}</Text><AddressText address={account?.email_address ?? ''} style={[typeScale.labelSmall, { color: colors.textMuted }]} /><Text numberOfLines={2} style={[typeScale.bodySmall, { color: colors.textMuted }]}>{draft.body_text}</Text></Pressable><Pressable testID={`draft-delete-${draft.id}`} accessibilityRole="button" accessibilityLabel={t('mobile.compose.deleteDraft')} disabled={!client || !online || deleting !== null || deletedIds.has(draft.id)} onPress={() => confirmDelete(draft)} style={styles.delete}><Trash2 color={colors.destructive} size={20} /></Pressable></View>;
    })}</ScrollView>}
    <M3Dialog visible={deleteTarget !== null} onDismiss={() => setDeleteTarget(null)} title={t('mobile.compose.deleteTitle')} body={t('mobile.compose.deleteBody')} actions={[{ label: t('mobile.compose.keepEditing'), onPress: () => setDeleteTarget(null) }, { label: t('mobile.compose.delete'), variant: 'filled', onPress: deleteConfirmed }]} />
  </View>;
}

const styles = StyleSheet.create({ screen: { flex: 1 }, header: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.md, paddingBottom: space.sm, borderBottomWidth: StyleSheet.hairlineWidth }, back: { width: MIN_TOUCH_SIZE, height: MIN_TOUCH_SIZE, alignItems: 'center', justifyContent: 'center' }, heading: { flex: 1, gap: 2 }, filters: { maxHeight: 56, flexGrow: 0 }, filterRow: { alignItems: 'center', gap: space.xs, paddingHorizontal: space.md }, state: { padding: space.lg, alignItems: 'center', gap: space.md, textAlign: 'center' }, list: { paddingHorizontal: space.lg, paddingTop: space.md, gap: space.sm }, row: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: radius.card, paddingLeft: space.md, paddingRight: space.xs }, content: { flex: 1, minHeight: 76, justifyContent: 'center', gap: 2, paddingVertical: space.sm }, delete: { width: MIN_TOUCH_SIZE, height: MIN_TOUCH_SIZE, alignItems: 'center', justifyContent: 'center' } });
