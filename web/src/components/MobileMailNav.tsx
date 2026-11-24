import type { Account, Folder, MessageList as MessageListPage, MessageSummary, UnifoldClient } from '@unifold/shared'
import type { InfiniteData } from '@tanstack/react-query'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronLeft, ChevronRight, Inbox, SquarePen } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { t } from '../appI18n'
import { useCompose } from '../hooks/useCompose'
import { applyOrder, useSidebarOrder } from '../hooks/useSidebarOrder'
import { cn } from '../lib/utils'
import { CategoryFilter } from './CategoryFilter'
import { FolderTabs, folderLabel } from './FolderTabs'
import { MessageList } from './MessageList'
import { AGGREGATE_VIEWS, AccountHeader, SMART_ENTRIES, type MailSelection, type SmartCategory } from './Sidebar'
import { ACTIVE_SLOT } from './SidebarAccountRow'
import { SortableList } from './SortableList'
import { ThreadReader } from './ThreadReader'
import { VerificationCodesView } from './VerificationCodesView'

export const DESKTOP_MEDIA_QUERY = '(min-width: 1024px)'

function readIsDesktop(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return true
  return Boolean(window.matchMedia(DESKTOP_MEDIA_QUERY)?.matches ?? true)
}
/** 监听 `(min-width: 1024px)`，≥1024px 为桌面三栏，否则为手机三级栈式导航。 */
export function useIsDesktop(): boolean {
  const [isDesktop, setIsDesktop] = useState<boolean>(readIsDesktop)
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const mql = window.matchMedia(DESKTOP_MEDIA_QUERY)
    if (!mql) return
    const update = (e?: MediaQueryListEvent) => setIsDesktop(e ? e.matches : mql.matches)
    setIsDesktop(mql.matches)
    if (typeof mql.addEventListener === 'function') {
      mql.addEventListener('change', update); return () => mql.removeEventListener('change', update)
    }
    mql.addListener?.(update); return () => mql.removeListener?.(update)
  }, [])
  return isDesktop
}

type MobileStep = 'mailboxes' | 'folder'

/** 手机端抽屉行：44px 触控高 + 内凹暖釉选中槽（与桌面侧栏 `ACTIVE_SLOT` 同款），按下不位移。 */
function mobileRowClass(active: boolean): string {
  return cn('flex min-h-11 w-full items-center gap-2.5 rounded-md px-3 text-left text-sm transition-[background-color,color,box-shadow] duration-150 ease-out motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
    active ? ACTIVE_SLOT : 'text-foreground hover:bg-muted active:bg-muted')
}

/** 聚合视图/智能分类的选中判定（手机端抽屉用）。 */
function isActiveView(sel: MailSelection, role: string): boolean {
  return sel.accountId === 'all' && sel.folderRole === role
}

function parseMobileUrl(search: string): { step: MobileStep; id: string; t: string | null; legacyAccountId: string | null } {
  const params = new URLSearchParams(search), m = params.get('m'), id = params.get('id') ?? '', t = params.get('t') || null
  if (m === 'account' && id) return { step: 'folder', id: 'inbox', t: null, legacyAccountId: id }
  return m === 'folder' && id ? { step: 'folder', id, t, legacyAccountId: null } : { step: 'mailboxes', id: '', t: null, legacyAccountId: null }
}

function buildMobileUrl(m: 'folder' | null, id = '', t: string | null = null): string {
  const params = new URLSearchParams(window.location.search)
  if (m) { params.set('m', m); params.set('id', id) } else { params.delete('m'); params.delete('id') }
  if (m === 'folder' && t) { params.set('t', t) } else { params.delete('t') }
  const qs = params.toString()
  return `${window.location.pathname}${qs ? `?${qs}` : ''}${window.location.hash}`
}

export interface MobileMailNavProps {
  client: UnifoldClient; accounts: Account[]; selection: MailSelection; onSelect: (selection: MailSelection) => void
  activeThreadId?: string | null; onSelectThread?: (threadId: string | null) => void
  searchQuery?: string; remoteSearch?: boolean; unreadOnly?: boolean; accountsError?: boolean; toolbar?: ReactNode
}

function MobileBackHeader({ title, mono, onBack }: { title: string; mono?: boolean; onBack: () => void }) {
  return (
    <header className="sticky top-0 z-10 flex min-h-11 items-center gap-2 border-b border-border bg-card px-2">
      <button type="button" onClick={onBack}
        className="inline-flex min-h-11 items-center gap-1 rounded-md px-2 text-sm font-medium text-foreground hover:bg-muted active:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <ChevronLeft aria-hidden="true" className="h-4 w-4 shrink-0" strokeWidth={1.75} /><span>{t('mail.mobile.back')}</span>
      </button>
      <h1 className={mono ? 'min-w-0 flex-1 truncate font-mono text-sm font-semibold text-foreground' : 'min-w-0 flex-1 truncate font-serif text-[22px] font-normal tracking-display-sm text-foreground'}>{title}</h1>
    </header>
  )
}

function MobileAccountItem({ client, account, active, onOpen }: {
  client: UnifoldClient; account: Account; active: boolean; onOpen: (account: Account, inbox?: Folder) => void
}) {
  const folders = useQuery({ queryKey: ['folders', account.id], queryFn: () => client.listFolders(account.id), staleTime: 30_000 })
  const list = folders.data?.folders ?? []
  const unread = list.reduce((sum, f) => sum + (f.unread_count || 0), 0)
  const inbox = list.find((f) => f.role === 'inbox') ?? list[0]
  return (
    <AccountHeader account={account} active={active} unreadCount={unread} onActivate={() => onOpen(account, inbox)} className="min-h-11 px-3"
      trailing={<ChevronRight aria-hidden="true" className="h-4 w-4 shrink-0 text-muted-foreground" strokeWidth={1.75} />} />
  )
}

/** 手机端页面栈：邮箱列表 → 邮件列表（单邮箱顶部带 FolderTabs，读信复用 ThreadReader）。 */
export function MobileMailNav({
  client, accounts, selection, onSelect, activeThreadId, onSelectThread,
  searchQuery = '', remoteSearch = false, unreadOnly = false, accountsError = false, toolbar,
}: MobileMailNavProps) {
  const queryClient = useQueryClient()
  const initial = parseMobileUrl(window.location.search)
  const [step, setStep] = useState<MobileStep>(initial.step)
  const [accountId, setAccountId] = useState<string>(initial.legacyAccountId ?? (selection.accountId !== 'all' ? selection.accountId : ''))
  const [activeSel, setActiveSel] = useState<MailSelection>(
    initial.legacyAccountId ? { accountId: initial.legacyAccountId, folderRole: 'inbox', folderId: '' } : selection,
  )
  const [folderTitle, setFolderTitle] = useState<string>('')
  const [innerThreadId, setInnerThreadId] = useState<string | null>(initial.t)
  const lastSearchRef = useRef<string>(window.location.search)
  const threadId = activeThreadId !== undefined ? activeThreadId : innerThreadId
  const setThreadId = onSelectThread ?? setInnerThreadId
  useEffect(() => { setActiveSel(selection) }, [selection])
  useEffect(() => {
    if (initial.t && onSelectThread && !activeThreadId) onSelectThread(initial.t)
    if (initial.legacyAccountId) {
      window.history.replaceState({ m: 'folder', id: 'inbox' }, '', buildMobileUrl('folder', 'inbox'))
      lastSearchRef.current = window.location.search
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const currentAccount = accounts.find((a) => a.id === accountId) ?? accounts[0] ?? null
  const accountFolders = useQuery({
    queryKey: ['folders', currentAccount?.id ?? ''], queryFn: () => client.listFolders(currentAccount!.id),
    enabled: Boolean(currentAccount) && step === 'folder' && accountId !== 'all', staleTime: 30_000,
  })
  const folders: Folder[] = accountFolders.data?.folders ?? []

  useEffect(() => {
    if (step !== 'folder' || !accountId || accountId === 'all' || activeSel.folderId || folders.length === 0) return
    const inbox = folders.find((f) => f.role === 'inbox') ?? folders[0]
    if (!inbox) return
    const next: MailSelection = { accountId, folderRole: inbox.role, folderId: inbox.id }
    setActiveSel(next); onSelect(next); setFolderTitle(folderLabel(inbox))
    window.history.replaceState({ m: 'folder', id: inbox.id, ...(threadId ? { t: threadId } : {}) }, '', buildMobileUrl('folder', inbox.id, threadId))
    lastSearchRef.current = window.location.search
  }, [step, accountId, activeSel.folderId, folders, onSelect, threadId])

  function pushStep(nextStep: MobileStep, m: 'folder' | null, id = '') {
    setStep(nextStep); window.history.pushState({ m, id }, '', buildMobileUrl(m, id)); lastSearchRef.current = window.location.search
  }

  function openThread(id: string | null) {
    setThreadId(id)
    if (id) {
      const urlId = activeSel.folderId || activeSel.folderRole
      window.history.pushState({ m: 'folder', id: urlId, t: id }, '', buildMobileUrl('folder', urlId, id))
      lastSearchRef.current = window.location.search
    }
  }

  function closeThread() {
    const st = window.history.state as { t?: string } | null
    if (st?.t) {
      window.history.back()
      return
    }
    const urlId = parseMobileUrl(window.location.search).id || activeSel.folderId || activeSel.folderRole
    window.history.replaceState({ m: 'folder', id: urlId }, '', buildMobileUrl('folder', urlId))
    lastSearchRef.current = window.location.search
    setThreadId(null)
  }

  function stepBack(useReplace = false) {
    if (threadId) { closeThread(); return }
    const write = useReplace ? window.history.replaceState.bind(window.history) : window.history.pushState.bind(window.history)
    setStep('mailboxes'); write({ m: null, id: '' }, '', buildMobileUrl(null))
    lastSearchRef.current = window.location.search
  }

  useEffect(() => {
    const onPopState = () => {
      if (window.location.search !== lastSearchRef.current) {
        lastSearchRef.current = window.location.search
        const parsed = parseMobileUrl(window.location.search)
        setStep(parsed.step)
        if (parsed.legacyAccountId) {
          setAccountId(parsed.legacyAccountId)
          setActiveSel({ accountId: parsed.legacyAccountId, folderRole: 'inbox', folderId: '' })
        }
        setThreadId(parsed.step === 'folder' ? parsed.t : null)
        return
      }
      if (threadId) { setThreadId(null); return }
      stepBack(true)
    }
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  })

  const matchedFolder = folders.find((f) => f.id === activeSel.folderId)
  const resolvedFolderTitle = (matchedFolder ? folderLabel(matchedFolder) : '') || folderTitle
    || (activeSel.category ? t(`mail.smart.${activeSel.category}`) : '')
    || (activeSel.folderRole === 'codes' ? t('mail.codes.title') : '')
    || t(AGGREGATE_VIEWS.find((v) => v.role === activeSel.folderRole)?.labelKey ?? 'nav.inbox')
  const slideClass = 'flex min-h-0 flex-1 flex-col animate-in slide-in-from-right-2 duration-150 ease-out motion-reduce:animate-none motion-reduce:transition-none'
  const chevron = <ChevronRight aria-hidden="true" className="h-4 w-4 shrink-0 text-muted-foreground" strokeWidth={1.75} />

  function selectAndOpenFolder(next: MailSelection, nextAccountId: string, title: string, urlId: string) {
    setActiveSel(next); onSelect(next); setThreadId(null); setAccountId(nextAccountId); setFolderTitle(title)
    pushStep('folder', 'folder', urlId)
  }

  function switchFolder(next: MailSelection) {
    const target = folders.find((f) => f.id === next.folderId)
    setActiveSel(next); onSelect(next); setThreadId(null)
    if (target) setFolderTitle(folderLabel(target))
    const urlId = next.folderId || next.folderRole
    window.history.replaceState({ m: 'folder', id: urlId }, '', buildMobileUrl('folder', urlId))
    lastSearchRef.current = window.location.search
  }

  function filterCategory(category?: SmartCategory) {
    const next = category
      ? { ...activeSel, category }
      : { accountId: activeSel.accountId, folderRole: activeSel.folderRole, folderId: activeSel.folderId }
    setActiveSel(next); onSelect(next); setThreadId(null)
  }

  /** 手机端邮箱行：点整行直接进该邮箱收件箱（无中间文件夹页）。 */
  function openAccount(a: Account, inbox?: Folder) {
    const fid = inbox?.id ?? ''
    selectAndOpenFolder({ accountId: a.id, folderRole: inbox?.role ?? 'inbox', folderId: fid }, a.id,
      inbox ? folderLabel(inbox) : t('nav.inbox'), fid || 'inbox')
  }

  const { aggregateIds, accountIds, saveAggregate, saveAccounts, aggregateError, accountsError: orderAccountsError } = useSidebarOrder(client)
  const orderedViews = applyOrder(AGGREGATE_VIEWS, aggregateIds, (v) => v.role)
  const orderedAccounts = applyOrder(accounts, accountIds, (a) => a.id)
  const isSingleAccount = Boolean(accountId && accountId !== 'all')
  const folderHeaderTitle = isSingleAccount ? (currentAccount?.email_address ?? resolvedFolderTitle) : resolvedFolderTitle

  let activeSummary: MessageSummary | null = null
  if (threadId) {
    for (const [, data] of queryClient.getQueriesData<InfiniteData<MessageListPage>>({ queryKey: ['messages'] })) {
      const found = data?.pages.flatMap((p) => p.messages).find((m) => m.thread_id === threadId || m.id === threadId)
      if (found) { activeSummary = found; break }
    }
  }

  return (
    <div data-testid="mobile-mail-nav" className="flex min-h-0 flex-1 flex-col bg-sidebar">
      {threadId ? (
        <div key={`thread:${threadId}`} className={cn(slideClass, 'bg-card')}>
          <MobileBackHeader title={resolvedFolderTitle} onBack={() => stepBack(false)} />
          <ThreadReader client={client} threadId={threadId} summary={activeSummary} />
        </div>
      ) : step === 'mailboxes' ? (
        <div key="mailboxes" className={cn(slideClass, 'bg-sidebar')}>
          <header className="sticky top-0 z-10 flex min-h-11 items-center border-b border-border bg-sidebar px-4"><h1 className="font-serif text-display-sm font-normal text-foreground">{t('mail.mobile.mailboxes')}</h1></header>
          {accountsError ? <p role="alert" className="px-4 py-2 text-xs text-destructive">{t('mail.inbox.accountsLoadFailed')}</p> : null}
          <section className="p-2">
            <h2 className="px-2 pb-1 text-xs text-muted-foreground">{t('mail.sidebar.aggregateHeading')}</h2>
            <SortableList
              items={orderedViews}
              getId={(v) => v.role}
              getName={(v) => t(v.labelKey)}
              onReorder={saveAggregate}
              label={t('mail.sidebar.aggregateHeading')}
              className="space-y-0.5"
              renderItem={(view) => {
                const active = isActiveView(activeSel, view.role)
                return (
                  <button type="button" aria-pressed={active}
                    onClick={() => selectAndOpenFolder({ accountId: 'all', folderRole: view.role, folderId: '' }, 'all', t(view.labelKey), view.role)}
                    className={mobileRowClass(active)}>
                    <Inbox aria-hidden="true" className="h-4 w-4 shrink-0" strokeWidth={1.75} /><span className="min-w-0 flex-1 truncate">{t(view.labelKey)}</span>{chevron}
                  </button>
                )
              }}
            />
            {aggregateError ? <p role="alert" className="px-2 pt-1 text-xs text-destructive">{aggregateError}</p> : null}
          </section>
          <section className="p-2 pt-0">
            <h2 className="px-2 pb-1 text-xs text-muted-foreground">{t('mail.smart.heading')}</h2>
            <ul className="space-y-0.5">
              {SMART_ENTRIES.map((item) => {
                const Icon = item.icon
                const next: MailSelection = item.role
                  ? { accountId: 'all', folderRole: item.role, folderId: '' }
                  : { accountId: 'all', folderRole: '', folderId: '', category: item.category }
                const active = item.role ? isActiveView(activeSel, item.role) : activeSel.accountId === 'all' && activeSel.category === item.category
                return (
                  <li key={item.key}>
                    <button type="button" aria-pressed={active}
                      onClick={() => selectAndOpenFolder(next, 'all', t(item.labelKey), item.role ?? item.category ?? '')}
                      className={mobileRowClass(active)}>
                      <Icon aria-hidden="true" className="h-4 w-4 shrink-0" strokeWidth={1.75} /><span className="min-w-0 flex-1 truncate">{t(item.labelKey)}</span>{chevron}
                    </button>
                  </li>
                )
              })}
            </ul>
          </section>
          <section className="p-2 pt-0">
            <h2 className="px-2 pb-1 text-xs text-muted-foreground">{t('mail.sidebar.accountsHeading')}</h2>
            {accounts.length === 0 ? <p className="px-2 py-2 text-xs text-faint">{t('mail.sidebar.noAccounts')}</p> : (
              <div>
                <SortableList
                  items={orderedAccounts}
                  getId={(a) => a.id}
                  getName={(a) => a.display_name || a.email_address}
                  onReorder={saveAccounts}
                  label={t('mail.sidebar.accountsHeading')}
                  className="space-y-0.5"
                  renderItem={(acc) => (
                    <MobileAccountItem client={client} account={acc} active={accountId === acc.id} onOpen={openAccount} />
                  )}
                />
                {orderAccountsError ? <p role="alert" className="px-2 pt-1 text-xs text-destructive">{orderAccountsError}</p> : null}
              </div>
            )}
          </section>
        </div>
      ) : (
        <div key={`folder:${accountId || activeSel.folderRole}`} className={cn(slideClass, 'bg-card')}>
          <MobileBackHeader title={folderHeaderTitle} mono={isSingleAccount} onBack={() => stepBack(false)} />
          {isSingleAccount ? (
            <>
              <FolderTabs folders={folders} selection={activeSel} onSelect={switchFolder}
                accountLabel={currentAccount?.display_name || currentAccount?.email_address} />
              <CategoryFilter value={activeSel.category} onChange={filterCategory} />
            </>
          ) : null}
          {activeSel.folderRole === 'codes' ? (
            <VerificationCodesView client={client} accounts={accounts} onOpenThread={(tid) => {
              const next: MailSelection = { accountId: 'all', folderRole: 'inbox', folderId: '' }
              setActiveSel(next); onSelect(next); openThread(tid)
            }} />
          ) : (
            <>
              {toolbar}
              <MessageList client={client} accounts={accounts} selection={activeSel} searchQuery={searchQuery} remoteSearch={remoteSearch} unreadOnly={unreadOnly} activeThreadId={threadId} onSelectThread={openThread} />
              <button type="button" aria-label={t('compose.title.new')} onClick={() => useCompose.getState().openCompose('new')}
                className="fixed bottom-20 right-4 z-30 flex h-12 items-center gap-2 rounded-full bg-[var(--compose)] px-4 text-sm font-medium text-[var(--compose-foreground)] shadow-lg hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <SquarePen aria-hidden="true" className="h-4 w-4" strokeWidth={1.75} /><span>{t('compose.title.new')}</span>
              </button>
            </>
          )}
        </div>
      )}
    </div>
  )
}
