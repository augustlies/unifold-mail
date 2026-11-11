import { QueryClient, QueryClientProvider, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { UnifoldApiError, type SystemStatusPayload } from '@unifold/shared'
import { StrictMode, useState } from 'react'
import { createRoot } from 'react-dom/client'
import 'virtual:unifold.css'
import { api, useAuthStore } from './auth'
import { t, useLocale } from './appI18n'
import { InstallAppButton } from './components/InstallAppButton'
import { useNewMailNotifications } from './hooks/useNewMailNotifications'
import { LanguageSwitcher } from './components/LanguageSwitcher'
import { AccountsPage } from './pages/AccountsPage'
import { InboxPage } from './pages/InboxPage'
import { LoginPage } from './pages/LoginPage'
import { SecuritySettingsPage } from './pages/SecuritySettingsPage'
import { registerServiceWorker } from './pwa/registerServiceWorker'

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

/** 登录后的主导航：收件箱为默认主视图，其后是邮箱账号与安全设置。 */
const MAIN_VIEWS = [
  { id: 'inbox', labelKey: 'nav.inbox' },
  { id: 'accounts', labelKey: 'nav.accounts' },
  { id: 'security', labelKey: 'nav.security' },
] as const

type MainView = (typeof MAIN_VIEWS)[number]['id']

/** 初始主视图取自 URL 的 `?view=`（系统通知点击直达用），非法值回退收件箱。 */
function initialView(): MainView {
  const wanted = new URLSearchParams(window.location.search).get('view')
  return MAIN_VIEWS.find((item) => item.id === wanted)?.id ?? 'inbox'
}

function AppShell() {
  const { phase, username, totpTicket, beginTotp, authenticate, reset, signOut } = useAuthStore()
  const [view, setView] = useState<MainView>(initialView)
  const notifications = useNewMailNotifications(api, phase === 'authenticated')

  if (phase !== 'authenticated') {
    return <LoginPage client={api} phase={phase} totpTicket={totpTicket} beginTotp={beginTotp} authenticate={authenticate} reset={reset} />
  }

  return (
    <main className="mx-auto max-w-7xl px-4 py-10">
      <MasterKeyWarningBanner />
      <nav className="mb-6 flex items-center gap-1 rounded-xl border border-slate-200 bg-white p-1 shadow-sm" aria-label={t('nav.mainNav')}>
        {MAIN_VIEWS.map((item) => (
          <button key={item.id} type="button" onClick={() => setView(item.id)} aria-pressed={view === item.id}
            className={view === item.id ? 'rounded-lg bg-indigo-50 px-4 py-2 text-sm font-medium text-indigo-700' : 'rounded-lg px-4 py-2 text-sm text-slate-600 transition hover:bg-slate-50'}>
            {t(item.labelKey)}
          </button>
        ))}
        <div className="ml-auto flex items-center gap-2 pr-1">
          {notifications.permission === 'default' ? <button type="button" onClick={() => void notifications.requestPermission()} className="rounded-lg px-4 py-2 text-sm text-slate-600 transition hover:bg-slate-50">{t('pwa.enableNotifications')}</button> : null}
          <InstallAppButton /><LanguageSwitcher client={api} /></div>
      </nav>
      {view === 'inbox' ? <InboxPage client={api} /> : null}
      {view === 'accounts' ? <AccountsPage client={api} username={username} onSignOut={signOut} /> : null}
      {view === 'security' ? <SecuritySettingsPage client={api} username={username} onSignOut={signOut} /> : null}
    </main>
  )
}

export default function App() {
  // 以当前语言作 key：切换语言后整棵界面重新挂载并重新取词。
  const locale = useLocale()
  return (
    <QueryClientProvider client={queryClient}>
      <AppShell key={locale} />
    </QueryClientProvider>
  )
}

const container = document.getElementById('root')
if (!container) throw new Error('Unifold web: #root element is missing')

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
void registerServiceWorker()
