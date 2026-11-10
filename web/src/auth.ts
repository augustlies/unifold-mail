import { UnifoldClient } from '@unifold/shared'
import { create } from 'zustand'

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

export const useAuthStore = create<AuthState>()((set) => ({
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
export const api = new UnifoldClient({
  baseUrl: import.meta.env.VITE_API_BASE_URL ?? '',
  onUnauthorized: () => {
    const state = useAuthStore.getState()
    if (state.phase === 'authenticated') state.reset()
  },
})
