import { QueryClient, QueryClientProvider, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { UnifoldApiError, type SystemStatusPayload } from '@unifold/shared'
import { AtSign, AlertTriangle, ChevronDown, Inbox, Loader2, LogOut, MailCheck, Settings, Shield, SquarePen, User, type LucideIcon } from 'lucide-react'
import { StrictMode, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import 'virtual:unifold.css'
import './styles/desktop-v7.css'
import './styles/porcelain.css'
import { api, useAuthStore } from './auth'
import { t, useLocale } from './appI18n'
import { ApprovalToastBanner } from './components/ApprovalToastBanner'
import { BrandLogo } from './components/BrandLogo'
import { useIsDesktop } from './components/MobileMailNav'
import { DeviceTools, MobileTabBar } from './components/MobileShell'
import { Button } from './components/ui/button'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from './components/ui/dropdown-menu'
import { useCompose } from './hooks/useCompose'
import { useNewMailNotifications } from './hooks/useNewMailNotifications'
import { OAuth2ReturnNotice } from './components/OAuth2ReturnNotice'
import { PendingCountBadge, usePendingApprovalCount } from './components/PendingApprovals'
import { MailNavPanel } from './components/MailNavPanel'
import { AccountsPage } from './pages/AccountsPage'
import { ApprovalsPage } from './pages/ApprovalsPage'
import { InboxPage } from './pages/InboxPage'
import { LoginPage } from './pages/LoginPage'
import { SecuritySettingsPage } from './pages/SecuritySettingsPage'
import { registerServiceWorker } from './pwa/registerServiceWorker'
import { cn } from './lib/utils'

export type { AuthPhase } from './auth'

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } },
})

const STATUS_KEY = ['system', 'status'] as const

/**
 * 主密钥未备份的置顶红色横幅（docs/DECISIONS.md D-06）：在所有界面上常驻，
 * 直到管理员确认已备份。
 */
function MasterKeyWarningBanner() {
  const queryClient = useQueryClient()

  const status = useQuery({
    queryKey: STATUS_KEY,
    queryFn: () => api.systemStatus(),
    staleTime: 30_000,
    refetchInterval: 60_000,
    retry: 1,
  })

  const ack = useMutation({
    mutationFn: () => api.ackMasterKeyBackup(),
    onSuccess: (payload) => {
      queryClient.setQueryData<SystemStatusPayload>(STATUS_KEY, (current) =>
        current ? { ...current, master_key_unbacked_up: payload.master_key_unbacked_up } : current,
      )
    },
  })

  if (!status.data?.master_key_unbacked_up) return null

  const failure =
    ack.error instanceof UnifoldApiError && (ack.error.status === 401 || ack.error.status === 403)
      ? t('banner.ackNeedLogin')
      : ack.isError
        ? t('banner.ackFailed')
        : null

  return (
    <div role="alert" className="sticky top-0 z-50 border-b border-red-800 bg-red-600 text-white">
      <div className="mx-auto flex max-w-5xl flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
        <div className="flex items-start gap-3">
          <AlertTriangle aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0" strokeWidth={2} />
          <div>
            <p className="text-sm font-semibold">{t('banner.title')}</p>
            <p className="mt-0.5 text-sm leading-relaxed text-red-50">{t('banner.body')}</p>
            {failure ? <p className="mt-1 text-xs font-medium text-red-100">{failure}</p> : null}
          </div>
        </div>

        <button
          type="button"
          className="inline-flex shrink-0 items-center justify-center rounded-lg bg-white px-4 py-2 text-sm font-semibold text-red-700 shadow-sm transition hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-70"
          disabled={ack.isPending}
          onClick={() => ack.mutate()}
        >
          {ack.isPending ? t('banner.acking') : t('banner.ack')}
        </button>
      </div>
    </div>
  )
}

export type MainView = 'inbox' | 'approvals' | 'accounts' | 'security'

const VALID_VIEWS: ReadonlySet<string> = new Set<MainView>(['inbox', 'approvals', 'accounts', 'security'])

/** 从 URL 查询参数解析初始/当前主视图：支持 `?view=`，并兼容旧链接 `?tab=approvals` 与 `?tab=其他`。 */
export function initialViewFromUrl(search: string = window.location.search): MainView {
  const params = new URLSearchParams(search)
  const wanted = params.get('view')
  if (wanted && VALID_VIEWS.has(wanted)) return wanted as MainView
  const tab = params.get('tab')
  if (tab === 'approvals') return 'approvals'
  if (tab) return 'security'
  return 'inbox'
}

/** 切换主视图时同步地址栏 `?view=`，并清掉不属于该视图的 `tab` / `approval` 参数。 */
export function pushViewUrl(next: MainView, options?: { tab?: string }): void {
  const url = new URL(window.location.href)
  url.searchParams.set('view', next)
  if (next !== 'security') url.searchParams.delete('tab')
  else if (options?.tab) url.searchParams.set('tab', options.tab)
  if (next !== 'approvals') url.searchParams.delete('approval')
  if (next !== 'inbox') {
    url.searchParams.delete('m')
    url.searchParams.delete('id')
    url.searchParams.delete('t')
  }
  const nextHref = `${url.pathname}${url.search}${url.hash}`
  if (nextHref !== `${window.location.pathname}${window.location.search}${window.location.hash}`) {
    window.history.pushState(null, '', nextHref)
  }
}

export function UserMenu({ username, onOpenSettings, onSignOut }: {
  username: string | null; onOpenSettings: () => void; onSignOut: () => void
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="ghost" size="sm" aria-label={t('nav.userMenu')} className="gap-1.5">
          <User className="h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
          <span className="max-w-[10rem] truncate">{username || t('nav.userMenu')}</span>
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48">
        {username ? (
          <>
            <DropdownMenuLabel className="truncate font-normal text-muted-foreground">{username}</DropdownMenuLabel>
            <DropdownMenuSeparator />
          </>
        ) : null}
        <DropdownMenuItem onSelect={onOpenSettings}>
          <Settings className="mr-2 h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
          {t('nav.settings')}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={onSignOut}>
          <LogOut className="mr-2 h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
          {t('nav.signOut')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** 登录后的主导航：收件箱为默认主视图，其后是邮箱账号与安全设置。 */
const MAIN_VIEWS: ReadonlyArray<{ id: MainView; labelKey: string; icon: LucideIcon }> = [
  { id: 'inbox', labelKey: 'nav.inbox', icon: Inbox },
  { id: 'approvals', labelKey: 'nav.approvals', icon: MailCheck },
  { id: 'accounts', labelKey: 'nav.accounts', icon: AtSign },
  { id: 'security', labelKey: 'nav.security', icon: Shield },
]

/**
 * 跟随系统深浅色：系统为深色时给 `<html>` 加 `.dark`（让 Tailwind `dark:` 变体生效），
 * 切回浅色时去掉；`<html>` 带 `.light`（强制浅色）时不加。
 */
function useSystemColorScheme() {
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return
    const query = window.matchMedia('(prefers-color-scheme: dark)')
    const root = document.documentElement
    const apply = () => root.classList.toggle('dark', query.matches && !root.classList.contains('light'))
    apply()
    query.addEventListener?.('change', apply)
    return () => query.removeEventListener?.('change', apply)
  }, [])
}

/** 主导航行：lucide 18px + 文字、行高 32px；当前项 `--selected` 底 + 左侧 2px 蓝色竖条。 */
function navRowClass(active: boolean): string {
  return cn(
    'v7-nav-primary-row relative flex h-8 w-full items-center gap-2.5 rounded-md px-2 text-left text-[13px] transition-colors duration-150 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
    active
      ? 'bg-selected font-semibold text-foreground before:absolute before:inset-y-1 before:left-0 before:w-0.5 before:rounded-r-sm before:bg-accent'
      : 'text-foreground/80 hover:bg-muted hover:text-foreground',
  )
}

export function AppShell() {
  const { phase, username, totpTicket, beginTotp, authenticate, reset, signOut } = useAuthStore()
  const [view, setView] = useState<MainView>(() => initialViewFromUrl())
  const notifications = useNewMailNotifications(api, phase === 'authenticated')
  const pendingCount = usePendingApprovalCount(api, phase === 'authenticated')
  const isDesktop = useIsDesktop()
  useSystemColorScheme()

  const navigateView = (next: MainView, options?: { tab?: string }) => {
    setView(next)
    pushViewUrl(next, options)
  }

  useEffect(() => {
    const syncFromUrl = () => setView(initialViewFromUrl())
    const onCustomView = (event: Event) => {
      const detail = (event as CustomEvent<{ view?: MainView }>).detail
      if (detail?.view && MAIN_VIEWS.some((item) => item.id === detail.view)) {
        setView(detail.view)
      }
    }
    window.addEventListener('popstate', syncFromUrl)
    window.addEventListener('unifold:view', onCustomView)
    return () => {
      window.removeEventListener('popstate', syncFromUrl)
      window.removeEventListener('unifold:view', onCustomView)
    }
  }, [])

  if (phase === 'checking') {
    return (
      <div role="status" className="flex min-h-screen flex-col items-center justify-center gap-4 bg-background font-sans text-muted-foreground">
        <BrandLogo size={40} />
        <p className="flex items-center gap-2 text-sm"><Loader2 aria-hidden="true" className="h-4 w-4 motion-safe:animate-spin" strokeWidth={1.75} />{t('login.checking')}</p>
      </div>
    )
  }

  if (phase !== 'authenticated') {
    return <LoginPage client={api} phase={phase} totpTicket={totpTicket} beginTotp={beginTotp} authenticate={authenticate} reset={reset} />
  }

  return (
    <div className="v7-shell min-h-screen bg-background font-sans text-foreground lg:grid lg:h-screen lg:grid-cols-[288px_minmax(0,1fr)] xl:grid-cols-[300px_minmax(0,1fr)] 2xl:grid-cols-[312px_minmax(0,1fr)] lg:overflow-hidden">
      <aside className="v7-aside hidden min-h-0 flex-col bg-sidebar py-3.5 pl-3 pr-2 lg:flex lg:py-4 lg:pl-4 lg:pr-3">
        <div className="mb-2.5 flex h-9 shrink-0 items-center px-1.5">
          <span className="hidden items-center gap-2.5 lg:inline-flex dark:hidden [.theme-cream_&]:hidden">
            <BrandLogo size={28} withWordmark />
          </span>
          <span className="inline-flex lg:hidden dark:inline-flex [.theme-cream_&]:inline-flex"><BrandLogo size={26} withWordmark /></span>
        </div>
        <Button type="button" onClick={() => useCompose.getState().openCompose('new')}
          className="desktop-compose-btn v7-compose-btn mb-4 ml-1 h-9 self-start justify-center gap-2 bg-[var(--compose)] px-[18px] text-[13px] font-medium text-[var(--compose-foreground)] hover:opacity-95">
          <SquarePen aria-hidden="true" className="h-4 w-4 shrink-0" strokeWidth={1.65} />
          <span>{t('compose.title.new')}</span>
        </Button>
        <div className="v7-nav-scroll flex min-h-0 flex-1 flex-col overflow-y-auto pr-1">
          <nav className="space-y-1" aria-label={t('nav.mainNav')}>
            {MAIN_VIEWS.map(({ id, labelKey, icon: Icon }) => (
              <button key={id} type="button" data-nav={id} onClick={() => navigateView(id)} aria-pressed={view === id}
                className={navRowClass(view === id)}>
                <Icon aria-hidden="true" className="h-[18px] w-[18px] shrink-0" strokeWidth={1.75} />
                <span className="min-w-0 truncate">{t(labelKey)}</span>
                {id === 'approvals' ? <PendingCountBadge count={pendingCount} /> : null}
              </button>
            ))}
          </nav>
          <div className="mt-4 flex flex-col">
            <MailNavPanel
              client={api}
              highlight={view === 'inbox'}
              hideCompose
              inlineScroll
              onPicked={() => {
                if (view !== 'inbox') navigateView('inbox')
              }}
            />
          </div>
        </div>
      </aside>

      <div className="flex min-h-0 min-w-0 flex-col">
        <MasterKeyWarningBanner />
        <header className="v7-global-header flex h-[52px] shrink-0 items-center justify-between gap-2 border-b border-border bg-card px-4 lg:h-10 lg:justify-end lg:border-b-0 lg:bg-background lg:px-5">
          <div className="lg:hidden"><BrandLogo size={24} withWordmark /></div>
          <div className="flex items-center gap-2">
            {isDesktop ? <DeviceTools client={api} notifications={notifications} layout="header" /> : null}
            <UserMenu
              username={username}
              onOpenSettings={() => navigateView('security', { tab: 'account' })}
              onSignOut={signOut}
            />
          </div>
        </header>
        <main className="min-h-0 flex-1 overflow-y-auto pb-[calc(3.5rem+env(safe-area-inset-bottom))] lg:pb-0 lg:pr-0">
          <OAuth2ReturnNotice />
          {view === 'inbox' ? <InboxPage client={api} /> : null}
          {view === 'approvals' ? (
            <div className="mx-auto max-w-5xl px-6 py-8"><ApprovalsPage client={api} /></div>
          ) : null}
          {view === 'accounts' ? (
            <div className="mx-auto max-w-5xl px-6 py-8"><AccountsPage client={api} username={username} onSignOut={signOut} /></div>
          ) : null}
          {view === 'security' ? (
            <div className="mx-auto max-w-5xl px-6 py-8">
              <SecuritySettingsPage
                client={api}
                username={username}
                onSignOut={signOut}
                deviceSettings={
                  !isDesktop ? <DeviceTools client={api} notifications={notifications} layout="settings" /> : undefined
                }
              />
            </div>
          ) : null}
        </main>
        <ApprovalToastBanner client={api} hidden={view === 'approvals'} layout={isDesktop ? 'dock' : 'toast'} preloadOnMount />
      </div>
      {!isDesktop ? (
        <MobileTabBar items={MAIN_VIEWS} view={view} onNavigate={navigateView} pendingCount={pendingCount} />
      ) : null}
    </div>
  )
}
export default function App() {
  // 以当前语言作 key：切换语言后整棵界面重新挂载并重新取词。
  const locale = useLocale()
  // 只在挂载时问一次服务器「我还登录着吗」；重复调用由 checkSession 合并。
  useEffect(() => { void useAuthStore.getState().checkSession() }, [])
  return (
    <QueryClientProvider client={queryClient}>
      <AppShell key={locale} />
    </QueryClientProvider>
  )
}

const container = document.getElementById('root')
if (container) {
  createRoot(container).render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
  void registerServiceWorker()
}
