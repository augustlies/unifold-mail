import type { Account, Folder, UnifoldClient } from '@unifold/shared'
import { useQuery } from '@tanstack/react-query'
import { ChevronLeft, ChevronRight, Inbox } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { t } from '../appI18n'
import { MessageList } from './MessageList'
import { AGGREGATE_VIEWS, AccountHeader, FolderRow, type MailSelection } from './Sidebar'
import { ThreadReader } from './ThreadReader'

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

type MobileStep = 'mailboxes' | 'account' | 'folder'

function parseMobileUrl(search: string): { step: MobileStep; id: string; t: string | null } {
  const params = new URLSearchParams(search), m = params.get('m'), id = params.get('id') ?? '', t = params.get('t') || null
  if (m === 'account' && id) return { step: 'account', id, t: null }
  return m === 'folder' && id ? { step: 'folder', id, t } : { step: 'mailboxes', id: '', t: null }
}

function buildMobileUrl(m: 'account' | 'folder' | null, id = '', t: string | null = null): string {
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
    <header className="sticky top-0 z-10 flex min-h-12 items-center gap-2 border-b border-border bg-card px-2">
      <button type="button" onClick={onBack}
        className="inline-flex min-h-12 items-center gap-1 rounded-md px-2 text-sm font-medium text-foreground hover:bg-muted active:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <ChevronLeft aria-hidden="true" className="h-4 w-4 shrink-0" strokeWidth={1.75} /><span>{t('mail.mobile.back')}</span>
      </button>
      <h1 className={mono ? 'min-w-0 flex-1 truncate font-mono text-sm font-semibold text-foreground' : 'min-w-0 flex-1 truncate font-serif text-lg font-bold text-foreground'}>{title}</h1>
    </header>
  )
}

function MobileAccountItem({ client, account, onOpen }: { client: UnifoldClient; account: Account; onOpen: (account: Account) => void }) {
  const folders = useQuery({ queryKey: ['folders', account.id], queryFn: () => client.listFolders(account.id), staleTime: 30_000 })
  const unread = (folders.data?.folders ?? []).reduce((sum, f) => sum + (f.unread_count || 0), 0)
  return (
    <li>
      <AccountHeader account={account} unreadCount={unread} onActivate={() => onOpen(account)} className="min-h-12 px-3 hover:bg-muted active:bg-muted"
        trailing={<ChevronRight aria-hidden="true" className="h-4 w-4 shrink-0 text-muted-foreground" strokeWidth={1.75} />} />
    </li>
  )
}

/** 手机端三级页面栈：邮箱列表 → 某邮箱文件夹 → 邮件列表（读信复用 ThreadReader）。 */
export function MobileMailNav({
  client, accounts, selection, onSelect, activeThreadId, onSelectThread,
  searchQuery = '', remoteSearch = false, unreadOnly = false, accountsError = false, toolbar,
}: MobileMailNavProps) {
  const initial = parseMobileUrl(window.location.search)
  const [step, setStep] = useState<MobileStep>(initial.step)
  const [accountId, setAccountId] = useState<string>(initial.step === 'account' ? initial.id : selection.accountId !== 'all' ? selection.accountId : '')
  const [activeSel, setActiveSel] = useState<MailSelection>(selection)
  const [folderTitle, setFolderTitle] = useState<string>('')
  const [innerThreadId, setInnerThreadId] = useState<string | null>(initial.t)
  const lastSearchRef = useRef<string>(window.location.search)
  const threadId = activeThreadId !== undefined ? activeThreadId : innerThreadId
  const setThreadId = onSelectThread ?? setInnerThreadId
  useEffect(() => { setActiveSel(selection) }, [selection])
  useEffect(() => {
    if (initial.t && onSelectThread && !activeThreadId) onSelectThread(initial.t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const currentAccount = accounts.find((a) => a.id === accountId) ?? accounts[0] ?? null
  const accountFolders = useQuery({
    queryKey: ['folders', currentAccount?.id ?? ''], queryFn: () => client.listFolders(currentAccount!.id),
    enabled: Boolean(currentAccount) && (step === 'account' || step === 'folder'), staleTime: 30_000,
  })
  const folders: Folder[] = accountFolders.data?.folders ?? []

  function pushStep(nextStep: MobileStep, m: 'account' | 'folder' | null, id = '') {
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
    if (step === 'folder' && accountId && accountId !== 'all') {
      setStep('account'); write({ m: 'account', id: accountId }, '', buildMobileUrl('account', accountId))
    } else {
      setStep('mailboxes'); write({ m: null, id: '' }, '', buildMobileUrl(null))
    }
    lastSearchRef.current = window.location.search
  }

  useEffect(() => {
    const onPopState = () => {
      if (window.location.search !== lastSearchRef.current) {
        lastSearchRef.current = window.location.search
        const parsed = parseMobileUrl(window.location.search)
        setStep(parsed.step)
        if (parsed.step === 'account') setAccountId(parsed.id)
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
  const resolvedFolderTitle = folderTitle || matchedFolder?.display_name || matchedFolder?.remote_name
    || t(AGGREGATE_VIEWS.find((v) => v.role === activeSel.folderRole)?.labelKey ?? 'nav.inbox')
  const slideClass = 'flex min-h-0 flex-1 flex-col bg-card animate-in slide-in-from-right-2 duration-150 ease-out motion-reduce:animate-none motion-reduce:transition-none'
  const chevron = <ChevronRight aria-hidden="true" className="h-4 w-4 shrink-0 text-muted-foreground" strokeWidth={1.75} />

  function selectAndOpenFolder(next: MailSelection, nextAccountId: string, title: string, urlId: string) {
    setActiveSel(next); onSelect(next); setThreadId(null); setAccountId(nextAccountId); setFolderTitle(title)
    pushStep('folder', 'folder', urlId)
  }

  return (
    <div data-testid="mobile-mail-nav" className="flex min-h-0 flex-1 flex-col bg-background">
      {threadId ? (
        <div key={`thread:${threadId}`} className={slideClass}>
          <MobileBackHeader title={resolvedFolderTitle} onBack={() => stepBack(false)} />
          <ThreadReader client={client} threadId={threadId} />
        </div>
      ) : step === 'mailboxes' ? (
        <div key="mailboxes" className={slideClass}>
          <header className="sticky top-0 z-10 flex min-h-12 items-center border-b border-border bg-card px-4">
            <h1 className="font-serif text-xl font-bold leading-7 tracking-[.01em] text-foreground">{t('mail.mobile.mailboxes')}</h1>
          </header>
          {accountsError ? <p role="alert" className="px-4 py-2 text-xs text-destructive">{t('mail.inbox.accountsLoadFailed')}</p> : null}
          <section className="p-2">
            <h2 className="px-2 pb-1 text-xs text-muted-foreground">{t('mail.sidebar.aggregateHeading')}</h2>
            <ul className="space-y-0.5">
              {AGGREGATE_VIEWS.map((view) => (
                <li key={view.role}>
                  <button type="button" onClick={() => selectAndOpenFolder({ accountId: 'all', folderRole: view.role, folderId: '' }, 'all', t(view.labelKey), view.role)}
                    className="flex min-h-12 w-full items-center gap-2.5 rounded-md px-3 text-left text-sm text-foreground transition-colors duration-150 ease-out hover:bg-muted active:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    <Inbox aria-hidden="true" className="h-4 w-4 shrink-0" strokeWidth={1.75} /><span className="min-w-0 flex-1 truncate">{t(view.labelKey)}</span>{chevron}
                  </button>
                </li>
              ))}
            </ul>
          </section>
          <section className="p-2 pt-0">
            <h2 className="px-2 pb-1 text-xs text-muted-foreground">{t('mail.sidebar.accountsHeading')}</h2>
            {accounts.length === 0 ? <p className="px-2 py-2 text-xs text-faint">{t('mail.sidebar.noAccounts')}</p> : (
              <ul className="space-y-0.5">
                {accounts.map((acc) => <MobileAccountItem key={acc.id} client={client} account={acc} onOpen={(a) => { setAccountId(a.id); pushStep('account', 'account', a.id) }} />)}
              </ul>
            )}
          </section>
        </div>
      ) : step === 'account' ? (
        <div key={`account:${currentAccount?.id ?? ''}`} className={slideClass}>
          <MobileBackHeader title={currentAccount?.email_address ?? t('mail.mobile.folders')} mono onBack={() => stepBack(false)} />
          <h2 className="px-4 pt-3 pb-1 text-xs text-muted-foreground">{t('mail.mobile.folders')}</h2>
          {accountFolders.isError ? <p role="alert" className="px-4 py-2 text-xs text-destructive">{t('mail.sidebar.foldersLoadFailed')}</p> : null}
          {currentAccount ? (
            <ul aria-label={currentAccount.display_name || currentAccount.email_address} className="space-y-0.5 p-2">
              {folders.map((folder) => (
                <li key={folder.id}>
                  <FolderRow folder={folder} active={activeSel.accountId === currentAccount.id && activeSel.folderId === folder.id} className="min-h-12 px-3 text-sm active:bg-muted" trailing={chevron}
                    onSelect={() => selectAndOpenFolder({ accountId: currentAccount.id, folderRole: folder.role, folderId: folder.id }, currentAccount.id, folder.display_name || folder.remote_name, folder.id)} />
                </li>
              ))}
              {!accountFolders.isLoading && folders.length === 0 ? <li className="px-3 py-2 text-xs text-faint">{t('mail.sidebar.noFolders')}</li> : null}
            </ul>
          ) : null}
        </div>
      ) : (
        <div key={`folder:${activeSel.folderId || activeSel.folderRole}`} className={slideClass}>
          <MobileBackHeader title={resolvedFolderTitle} onBack={() => stepBack(false)} />{toolbar}
          <MessageList client={client} accounts={accounts} selection={activeSel} searchQuery={searchQuery} remoteSearch={remoteSearch} unreadOnly={unreadOnly} activeThreadId={threadId} onSelectThread={openThread} />
        </div>
      )}
    </div>
  )
}
