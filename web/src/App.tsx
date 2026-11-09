import {
  QueryClient,
  QueryClientProvider,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { UnifoldApiError, UnifoldClient, type HealthPayload } from '@unifold/shared'
import i18n from 'i18next'
import { StrictMode, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { create } from 'zustand'
import 'virtual:unifold.css'
import { AccountsPage } from './pages/AccountsPage'
import { InboxPage } from './pages/InboxPage'
import { LoginPage } from './pages/LoginPage'
import { SecuritySettingsPage } from './pages/SecuritySettingsPage'

const t = (key: string) => i18n.t(key)

const resources = {
  'zh-CN': {
    translation: {
      app: {
        brand: '归一 Unifold', tagline: '自托管多邮箱聚合与 AI Agent 安全网关', logout: '退出登录',
      },
      login: {
        title: '登录', subtitle: '使用管理员账号进入「归一」', username: '用户名', password: '密码',
        submit: '登录', submitting: '正在登录…', totpTitle: '两步验证',
        totpHint: '请输入身份验证器中的 6 位动态码。',
        code: '动态码', verify: '验证并进入', verifying: '正在验证…',
        useRecovery: '使用恢复码', useTotp: '使用动态码', recoveryCode: '恢复码',
        recoveryHint: '请输入 8 位一次性恢复码（形如 A1B2-C3D4）。',
        back: '返回上一步',
        invalidCredentials: '用户名或密码不正确。',
        invalidCode: '动态码或恢复码不正确，请重试。',
        ticketExpired: '验证已超时，请重新输入用户名和密码。',
        rateLimited: '尝试次数过多，请 15 分钟后再试。',
        networkError: '网络异常，请确认服务已启动。',
        errorGeneric: '登录失败，请稍后重试。',
      },
      security: {
        title: '安全设置', subtitle: '为管理员账号开启 TOTP 两步验证，登录时需要额外的 6 位动态码。',
        totpName: '两步验证（TOTP）', enabled: '已启用',
        enabledHint: '两步验证已生效。下次登录时，除密码外还需要输入身份验证器中的动态码。',
        viewCodes: '查看恢复码',
        intro:
          '开启后，每次登录都需要输入身份验证器生成的动态码；即使密码泄露，攻击者也无法进入。',
        start: '开始绑定', starting: '正在生成…', manual: '无法扫码？手动输入密钥：',
        scan: '用 Google Authenticator、1Password 等应用扫描二维码。',
        codeLabel: '输入验证器显示的 6 位动态码', activate: '激活两步验证', activating: '正在激活…',
        recoveryTitle: '请立即保存恢复码',
        recoveryHint:
          '以下 8 个恢复码只显示这一次。每个恢复码只能使用一次，请与密码分开保管。',
        copy: '复制全部', copied: '已复制', copyFailed: '复制失败，请手动选择文本。',
        download: '下载 .txt', saved: '我已保存，关闭',
        errorEnabled: '两步验证已启用。如需重新绑定，请先关闭后再试。',
        errorTicket: '绑定已超时，请重新开始。',
        errorCode: '动态码不正确，请核对后重试。',
        errorExpired: '登录状态已过期，请重新登录。',
        errorGeneric: '操作失败，请稍后重试。',
      },
      banner: {
        title: '主密钥尚未备份',
        body: '系统首次启动自动生成了主密钥（/etc/unifold/master.key），请立即将该密钥文件单独备份到安全位置！数据库与主密钥缺一不可。',
        ack: '我已妥善备份',
        acking: '正在确认…',
        ackNeedLogin: '请先登录管理员账号，再确认已备份。',
        ackFailed: '确认失败，请稍后重试。',
      },
    },
  },
  'en-US': {
    translation: {
      app: {
        brand: 'Unifold', tagline: 'Self-hosted mailbox aggregation and a safe gateway for AI agents', logout: 'Sign out',
      },
      login: {
        title: 'Sign in', subtitle: 'Use your administrator account to enter Unifold',
        username: 'Username', password: 'Password', submit: 'Sign in', submitting: 'Signing in…',
        totpTitle: 'Two-factor verification',
        totpHint: 'Enter the 6-digit code from your authenticator app.',
        code: 'Code', verify: 'Verify and continue', verifying: 'Verifying…',
        useRecovery: 'Use a recovery code', useTotp: 'Use an authenticator code',
        recoveryCode: 'Recovery code',
        recoveryHint: 'Enter one of the 8 single-use recovery codes (e.g. A1B2-C3D4).',
        back: 'Back',
        invalidCredentials: 'Incorrect username or password.',
        invalidCode: 'That code is not valid. Try again.',
        ticketExpired: 'The verification window expired. Sign in again.',
        rateLimited: 'Too many attempts. Try again in 15 minutes.',
        networkError: 'Network error. Is the service running?',
        errorGeneric: 'Sign-in failed. Try again later.',
      },
      security: {
        title: 'Security', subtitle: 'Protect the administrator account with TOTP two-factor authentication.',
        totpName: 'Two-factor authentication (TOTP)', enabled: 'Enabled',
        enabledHint:
          'Two-factor authentication is active. Future sign-ins need both the password and a code.',
        viewCodes: 'View recovery codes',
        intro:
          'Once enabled, every sign-in also requires a code from your authenticator app, so a leaked password alone is not enough.',
        start: 'Set up', starting: 'Generating…', manual: 'Cannot scan? Enter this secret manually:',
        scan: 'Scan the QR code with Google Authenticator, 1Password or a similar app.',
        codeLabel: 'Enter the 6-digit code shown by your app',
        activate: 'Activate two-factor authentication', activating: 'Activating…',
        recoveryTitle: 'Save your recovery codes now',
        recoveryHint:
          'These 8 codes are shown only once. Each code works a single time; keep them apart from your password.',
        copy: 'Copy all', copied: 'Copied', copyFailed: 'Copy failed. Select the text manually.',
        download: 'Download .txt', saved: 'I saved them, close',
        errorEnabled: 'Two-factor authentication is already enabled. Disable it first to re-enrol.',
        errorTicket: 'The enrolment window expired. Start again.',
        errorCode: 'That code is not valid. Check it and try again.',
        errorExpired: 'Your session expired. Sign in again.',
        errorGeneric: 'Something went wrong. Try again later.',
      },
      banner: {
        title: 'Master key not backed up',
        body: 'The master key was generated automatically on first start (/etc/unifold/master.key). Copy that key file to a safe place right now — the database and the master key are both required.',
        ack: 'I have backed it up',
        acking: 'Confirming…',
        ackNeedLogin: 'Sign in as the administrator before confirming the backup.',
        ackFailed: 'Could not record the confirmation. Try again later.',
      },
    },
  },
} as const

void i18n.init({
  initAsync: false, lng: 'zh-CN', fallbackLng: 'en-US', supportedLngs: ['zh-CN', 'en-US'],
  interpolation: { escapeValue: false }, resources,
})

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } },
})

const SESSION_KEY = 'unifold.web.session'

export type AuthPhase = 'anonymous' | 'totp' | 'authenticated'

interface AuthState {
  phase: AuthPhase
  username: string | null
  totpTicket: string | null
  beginTotp: (ticket: string, username: string) => void
  authenticate: (username: string) => void
  reset: () => void
  signOut: () => Promise<void>
}

function restore(): boolean {
  try {
    return window.sessionStorage.getItem(SESSION_KEY) === '1'
  } catch {
    return false
  }
}

function remember(active: boolean): void {
  try {
    if (active) window.sessionStorage.setItem(SESSION_KEY, '1')
    else window.sessionStorage.removeItem(SESSION_KEY)
  } catch {
    // 浏览器可能禁用存储；内存状态在当前标签页内仍然可用。
  }
}

const useAuthStore = create<AuthState>()((set) => ({
  phase: restore() ? 'authenticated' : 'anonymous',
  username: null,
  totpTicket: null,
  beginTotp: (totpTicket, username) => set({ phase: 'totp', totpTicket, username }),
  authenticate: (username) => {
    remember(true)
    set({ phase: 'authenticated', username, totpTicket: null })
  },
  reset: () => {
    remember(false)
    set({ phase: 'anonymous', username: null, totpTicket: null })
  },
  signOut: async () => {
    try {
      await api.logout()
    } catch {
      // Cookie 可能已失效，清空本地状态即可。
    }
    remember(false)
    set({ phase: 'anonymous', username: null, totpTicket: null })
  },
}))

/**
 * 浏览器持有 httpOnly 会话 Cookie，客户端只镜像 CSRF Token。已登录界面收到 401
 * 说明会话过期；登录或 TOTP 校验阶段的 401 只是口令错误，由页面自行提示。
 */
const api = new UnifoldClient({
  baseUrl: import.meta.env.VITE_API_BASE_URL ?? '',
  onUnauthorized: () => {
    const state = useAuthStore.getState()
    if (state.phase === 'authenticated') state.reset()
  },
})

const HEALTH_KEY = ['system', 'health'] as const

/**
 * 主密钥未备份的置顶红色横幅（docs/DECISIONS.md D-06）：在所有界面上常驻，
 * 直到管理员确认已备份。
 */
function MasterKeyWarningBanner() {
  const queryClient = useQueryClient()

  const health = useQuery({
    queryKey: HEALTH_KEY,
    queryFn: () => api.health(),
    staleTime: 30_000,
    refetchInterval: 60_000,
    retry: 1,
  })

  const ack = useMutation({
    mutationFn: () => api.ackMasterKeyBackup(),
    onSuccess: (payload) => {
      queryClient.setQueryData<HealthPayload>(HEALTH_KEY, (current) =>
        current ? { ...current, master_key_unbacked_up: payload.master_key_unbacked_up } : current,
      )
    },
  })

  if (!health.data?.master_key_unbacked_up) return null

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
  { id: 'inbox', label: '收件箱' },
  { id: 'accounts', label: '邮箱账号' },
  { id: 'security', label: '安全设置' },
] as const

type MainView = (typeof MAIN_VIEWS)[number]['id']

function AppShell() {
  const { phase, username, totpTicket, beginTotp, authenticate, reset, signOut } = useAuthStore()
  const [view, setView] = useState<MainView>('inbox')

  if (phase !== 'authenticated') {
    return <LoginPage client={api} phase={phase} totpTicket={totpTicket} beginTotp={beginTotp} authenticate={authenticate} reset={reset} />
  }

  return (
    <main className="mx-auto max-w-7xl px-4 py-10">
      <nav className="mb-6 flex gap-1 rounded-xl border border-slate-200 bg-white p-1 shadow-sm" aria-label="主导航">
        {MAIN_VIEWS.map((item) => (
          <button key={item.id} type="button" onClick={() => setView(item.id)} aria-pressed={view === item.id}
            className={view === item.id ? 'rounded-lg bg-indigo-50 px-4 py-2 text-sm font-medium text-indigo-700' : 'rounded-lg px-4 py-2 text-sm text-slate-600 transition hover:bg-slate-50'}>
            {item.label}
          </button>
        ))}
      </nav>
      {view === 'inbox' ? <InboxPage client={api} /> : null}
      {view === 'accounts' ? <AccountsPage client={api} username={username} onSignOut={signOut} /> : null}
      {view === 'security' ? <SecuritySettingsPage client={api} username={username} onSignOut={signOut} /> : null}
    </main>
  )
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <MasterKeyWarningBanner />
      <AppShell />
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
