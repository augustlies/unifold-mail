import { Fragment, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';
import { useIsRestoring, useQueries, useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ChevronDown, ChevronRight, ChevronUp, FileText, Inbox, KeyRound, Mail, Pencil, Plus, Search, Star } from 'lucide-react-native';
import type { UnifoldClient } from '@unifold/shared';

import { useAuthStore } from '../auth/authStore';
import { BrandMark } from '../components/BrandMark';
import type { InboxSelection } from '../components/AccountFolderSheet';
import { KiroweenHomeBanner } from '../components/KiroweenArt';
import { MailboxAccountCard } from '../components/MailboxAccountCard';
import { AppButton } from '../components/ui/Primitives';
import { t, type MobileTranslationKey } from '../i18n/mobileI18n';
import { useHeadingStyle, useTheme } from '../theme/ThemeProvider';
import { space } from '../theme/tokens';
import { tabularNums, typeScale } from '../theme/typography';
import { cacheScopeId } from '../offline/cacheScope';
import { useMailboxAccountOrder } from './useMailboxAccountOrder';
import { useMailboxAccountDrag } from './useMailboxAccountDrag';
import { styles } from './MailboxHomeStyles';

export interface MailboxHomeScreenProps {
  client?: UnifoldClient | null;
  onOpenMailbox?: (selection: InboxSelection) => void;
  onSearch?: (accountId?: string) => void;
  onOpenOtp?: () => void;
  onCompose?: () => void;
  onAddAccount?: () => void;
  onOpenDrafts?: () => void;
}

/** 目录优先：快捷范围、智能分类与可折叠账号树；点选后交给独立列表屏。 */
export function MailboxHomeScreen({ client: injected, onOpenMailbox, onSearch, onOpenOtp, onCompose, onAddAccount, onOpenDrafts }: MailboxHomeScreenProps) {
  useTranslation();
  const stored = useAuthStore((state) => state.client);
  const serverUrl = useAuthStore((state) => state.serverUrl);
  const username = useAuthStore((state) => state.username);
  const scope = cacheScopeId({ serverUrl, username });
  const client = injected === undefined ? stored : injected;
  const { colors } = useTheme();
  const headingStyle = useHeadingStyle();
  const insets = useSafeAreaInsets();
  const [refreshing, setRefreshing] = useState(false);
  const [smartExpanded, setSmartExpanded] = useState(false);
  const restoring = useIsRestoring();
  const accountsQuery = useQuery({ queryKey: ['accounts'], enabled: client !== null && !restoring,
    queryFn: async () => client ? (await client.listAccounts()).accounts : [] });
  const accounts = accountsQuery.data ?? [];
  const ids = useMemo(() => accountsQuery.data?.map((account) => account.id) ?? [], [accountsQuery.data]);
  const { order, ready, move } = useMailboxAccountOrder(scope, ids,
    !restoring && !accountsQuery.isPlaceholderData && accountsQuery.isSuccess && accountsQuery.isFetchedAfterMount);
  const { drag, scrollRef, viewport, positions, start, update, finish, announceMove } = useMailboxAccountDrag(order, move);
  const folderQueries = useQueries({ queries: accounts.map((account) => ({
    queryKey: ['folders', account.id], enabled: client !== null && !restoring, staleTime: 30_000,
    queryFn: async () => client ? (await client.listFolders(account.id)).folders : [],
  })) });
  const drafts = useQuery({ queryKey: ['app-drafts'], enabled: client !== null && !restoring,
    queryFn: async () => client ? client.listDrafts() : { drafts: [] } });
  const unread = folderQueries.reduce((sum, query) => sum + (query.data ?? [])
    .filter((folder) => folder.role === 'inbox').reduce((count, folder) => count + folder.unread_count, 0), 0);
  const open = (selection: Omit<InboxSelection, 'accountId'>) => onOpenMailbox?.({ accountId: null, ...selection });
  const quickRows = [
    { id: 'all', Icon: Inbox, label: 'mobile.home.allInbox', count: unread, onPress: () => open({ folderRole: 'inbox' }) },
    { id: 'unread', Icon: Mail, label: 'mobile.home.unreadMail', count: unread, onPress: () => open({ folderRole: 'inbox', unreadOnly: true }) },
    { id: 'starred', Icon: Star, label: 'mobile.home.starredMail', onPress: () => open({ folderRole: 'starred' }) },
    { id: 'otp', Icon: KeyRound, label: 'mobile.search.otpTitle', onPress: onOpenOtp },
    { id: 'drafts', Icon: FileText, label: 'mobile.home.draftsApp', count: drafts.data?.drafts.length, onPress: onOpenDrafts },
  ] as const;
  const refresh = async () => {
    setRefreshing(true);
    try { await Promise.all([accountsQuery.refetch(), drafts.refetch(), ...folderQueries.map((query) => query.refetch())]); }
    finally { setRefreshing(false); }
  };
  const SmartChevron = smartExpanded ? ChevronUp : ChevronDown;
  const sectionTitle = (key: MobileTranslationKey) => <Text accessibilityRole="header"
    style={[typeScale.labelMedium, styles.sectionTitle, { color: colors.textFaint }]}>{t(key)}</Text>;
  return (
    <View testID="mailbox-home-screen" style={[styles.screen, { backgroundColor: colors.background }]}>
      <View style={[styles.appBar, { paddingTop: insets.top, paddingLeft: insets.left + space.lg, paddingRight: insets.right + space.lg }]}>
        <View style={styles.brandRow}><BrandMark size={22} />
          <Text accessibilityRole="header" style={[headingStyle(typeScale.titleLarge, t('app.brand')), { color: colors.text }]}>{t('app.brand')}</Text>
        </View>
        <Pressable testID="home-compose" accessibilityRole="button" accessibilityLabel={t('mobile.inbox.compose')} onPress={onCompose} style={({ pressed }) => [styles.iconButton, { opacity: pressed ? 0.6 : 1 }]}>
          <Pencil size={22} color={colors.text} />
        </Pressable>
      </View>
      <ScrollView ref={scrollRef} testID="home-directory" scrollEnabled={!drag} scrollEventThrottle={16}
        onLayout={({ nativeEvent }) => { viewport.current.height = nativeEvent.layout.height; }}
        onContentSizeChange={(_width, height) => { viewport.current.content = height; }}
        onScroll={({ nativeEvent }) => { viewport.current.offset = nativeEvent.contentOffset.y; }} contentContainerStyle={[styles.listContent, { paddingBottom: insets.bottom + space.xl }]}
        refreshControl={<RefreshControl enabled={!drag} refreshing={refreshing} onRefresh={() => void refresh()} colors={[colors.accent]} tintColor={colors.accent} />}>
        <KiroweenHomeBanner />
        <Pressable testID="home-search-bar" accessibilityRole="button" accessibilityLabel={t('mobile.home.searchPlaceholder')}
          onPress={() => onSearch?.()} style={({ pressed }) => [styles.search, { backgroundColor: colors.surfaceVariant, borderColor: colors.inputBorder, opacity: pressed ? 0.65 : 1 }]}>
          <Search size={20} color={colors.textFaint} /><Text style={[typeScale.bodyMedium, styles.folderName, { color: colors.textFaint }]}>{t('mobile.home.searchPlaceholder')}</Text>
        </Pressable>
        <View>{sectionTitle('mobile.home.quickSection')}
          <View style={[styles.accountCard, { backgroundColor: colors.surface, borderColor: colors.rim }]}>
            {quickRows.map(({ id, Icon, label, onPress, ...row }, index) => <Fragment key={id}>
              {index > 0 ? <View style={[styles.separator, { borderBottomColor: colors.outline }]} /> : null}
              <Pressable testID={`home-quick-${id}`} accessibilityRole="button" accessibilityLabel={t(label)} onPress={onPress} style={({ pressed }) => [styles.quickRow, { backgroundColor: pressed ? colors.surfaceVariant : colors.surface }]}>
                <Icon size={20} color={id === 'otp' ? colors.accent : colors.textMuted} />
                <Text style={[typeScale.bodyLarge, styles.folderName, { color: colors.text }]}>{t(label)}</Text>
                {'count' in row && (row.count ?? 0) > 0 ? <Text testID={`home-count-${id}`} style={[typeScale.labelLarge, tabularNums, { color: id === 'all' ? colors.accent : colors.textMuted, fontWeight: id === 'all' ? '700' : '500' }]}>{row.count}</Text> : null}
                <ChevronRight size={18} color={colors.textFaint} />
              </Pressable>
            </Fragment>)}
          </View>
        </View>
        <View style={styles.sectionHeader}>{sectionTitle('mobile.home.accountsSection')}
          <Pressable testID="home-add-account-top" accessibilityRole="button" accessibilityLabel={t('mobile.home.addAccount')} onPress={onAddAccount} style={styles.addButton}>
            <Plus size={18} color={colors.accent} /><Text style={[typeScale.labelLarge, { color: colors.accent }]}>{t('mobile.home.addAccount')}</Text>
          </Pressable>
        </View>
        {accountsQuery.isLoading ? <ActivityIndicator testID="home-accounts-loading" color={colors.accent} /> : null}
        {accountsQuery.isError ? <View style={styles.state}><Text style={[typeScale.bodyMedium, { color: colors.textMuted }]}>{t('mobile.home.accountsError')}</Text>
          <AppButton testID="home-accounts-retry" label={t('mail.thread.retry')} onPress={() => void accountsQuery.refetch()} />
        </View> : null}
        {accountsQuery.isSuccess && accounts.length === 0 ? <View style={[styles.accountCard, styles.state, { backgroundColor: colors.surface, borderColor: colors.rim }]}>
          <Inbox size={32} color={colors.textFaint} /><Text style={[typeScale.bodyMedium, { color: colors.textMuted }]}>{t('mobile.home.emptyHint')}</Text>
          <AppButton testID="home-add-account" label={t('mobile.home.addAccount')} onPress={onAddAccount} />
        </View> : null}
        {order.length > 0 ? <View style={styles.accountList}>
          {order.map((id, index) => {
            const accountIndex = ids.indexOf(id);
            const account = accounts[accountIndex]!;
            const folders = folderQueries[accountIndex];
            const active = drag?.id === id;
            const destination = drag?.target === id && !active;
            return <View key={id} testID={`home-account-row-${id}`}
              onLayout={({ nativeEvent }) => { positions.current.set(id, nativeEvent.layout); }}
              style={active ? { zIndex: 1, transform: [{ translateY: drag.delta }] } : undefined}>
              <MailboxAccountCard account={account} folders={folders?.data ?? []}
                defaultExpanded={accounts.length === 1} loading={folders?.isLoading ?? false} error={folders?.isError ?? false}
                onRetry={() => { void folders?.refetch(); }} onOpenMailbox={onOpenMailbox}
                reorder={ready && order.length > 1 ? {
                  active, before: order[index - 1], after: order[index + 1],
                  start: (pointer) => start(id, pointer), update: (pointer) => update(id, pointer),
                  finish: (success) => finish(id, success), move: (target) => announceMove(id, target),
                } : undefined} />
              {destination ? <View pointerEvents="none" style={[styles.dropMarker,
                order.indexOf(drag.id) < index ? styles.dropBelow : styles.dropAbove, { backgroundColor: colors.accent }]} /> : null}
            </View>;
          })}
        </View> : null}
        <View>
          <Pressable testID="home-smart-toggle" accessibilityRole="button" accessibilityState={{ expanded: smartExpanded }}
            onPress={() => setSmartExpanded((expanded) => !expanded)}
            style={({ pressed }) => [styles.smartHeader, { backgroundColor: pressed ? colors.surfaceVariant : colors.surface, borderColor: colors.rim }]}>
            <Text style={[typeScale.labelLarge, styles.folderName, { color: colors.text }]}>{t('mobile.home.smartSection')}</Text>
            <SmartChevron size={18} color={colors.textMuted} />
          </Pressable>
          {smartExpanded ? <View style={styles.smartRow}>
            {(['important', 'billing', 'promo'] as const).map((category) => <Pressable key={category} testID={`home-smart-${category}`}
              accessibilityRole="button" onPress={() => open({ folderRole: 'inbox', category })}
              style={({ pressed }) => [styles.smartChip, { backgroundColor: pressed ? colors.surfaceVariant : colors.surface, borderColor: colors.rim }]}>
              <Text style={[typeScale.labelLarge, { color: colors.text }]}>{t(`mail.smart.${category}`)}</Text>
            </Pressable>)}
          </View> : null}
        </View>
      </ScrollView>
    </View>
  );
}
