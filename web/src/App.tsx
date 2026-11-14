import { QueryClient, QueryClientProvider, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { UnifoldApiError, type SystemStatusPayload } from '@unifold/shared'
import { AtSign, ChevronDown, Inbox, Loader2, LogOut, MailCheck, Settings, Shield, User, type LucideIcon } from 'lucide-react'
import { StrictMode, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import 'virtual:unifold.css'
import { api, useAuthStore } from './auth'
import { t, useLocale } from './appI18n'
import { ApprovalToastBanner } from './components/ApprovalToastBanner'
import { BrandLogo } from './components/BrandLogo'
import { useIsDesktop } from './components/MobileMailNav'
import { DeviceTools, MobileTabBar } from './components/MobileShell'
import { Button } from './components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from './components/ui/dropdown-menu'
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
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            className="mt-0.5 h-5 w-5 shrink-0"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" />
            <path d="M12 9v4" />
            <path d="M12 17h.01" />
          </svg>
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

export function UserMenu({
  username,
  onOpenSettings,
  onSignOut,
}: {
  username: string | null
  onOpenSettings: () => void
  onSignOut: () => void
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

/** 主导航行：lucide 20px + 文字、行高 32px；当前项 `--selected` 底 + 左侧 2px 墨蓝竖条。 */
function navRowClass(active: boolean): string {
  return cn(
    'relative flex h-8 w-full items-center gap-2.5 rounded-md px-2 text-left text-[13px] text-foreground transition-colors duration-150 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
    active
      ? 'bg-selected font-bold before:absolute before:inset-y-1 before:left-0 before:w-0.5 before:rounded-r-sm before:bg-accent'
      : 'hover:bg-muted',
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
    <div className="min-h-screen bg-background font-sans text-foreground lg:grid lg:h-screen lg:grid-cols-[288px_minmax(0,1fr)] lg:overflow-hidden">
      <aside className="hidden min-h-0 flex-col bg-sidebar py-4 pl-3 pr-2.5 lg:flex">
        <div className="mb-3 flex h-9 items-center px-2"><BrandLogo size={28} withWordmark /></div>
        <nav className="space-y-0.5" aria-label={t('nav.mainNav')}>
          {MAIN_VIEWS.map(({ id, labelKey, icon: Icon }) => (
            <button key={id} type="button" onClick={() => navigateView(id)} aria-pressed={view === id}
              className={navRowClass(view === id)}>
              <Icon aria-hidden="true" className="h-5 w-5 shrink-0" strokeWidth={1.75} />
              <span className="min-w-0 truncate">{t(labelKey)}</span>
              {id === 'approvals' ? <PendingCountBadge count={pendingCount} /> : null}
            </button>
          ))}
        </nav>
        <div className="mt-3 flex min-h-0 flex-1 flex-col">
          <MailNavPanel
            client={api}
            highlight={view === 'inbox'}
            onPicked={() => {
              if (view !== 'inbox') navigateView('inbox')
            }}
          />
        </div>
      </aside>

      <div className="flex min-h-0 min-w-0 flex-col">
        <MasterKeyWarningBanner />
        <header className="flex h-[52px] shrink-0 items-center justify-between gap-2 border-b border-border bg-card px-4 lg:justify-end">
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
        <main className="min-h-0 flex-1 overflow-auto pb-[calc(3.5rem+env(safe-area-inset-bottom))] lg:pb-0">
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
      </div>
      {!isDesktop ? (
        <MobileTabBar items={MAIN_VIEWS} view={view} onNavigate={navigateView} pendingCount={pendingCount} />
      ) : null}
      <ApprovalToastBanner client={api} hidden={view === 'approvals'} />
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
