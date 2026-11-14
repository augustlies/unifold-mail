import { UnifoldApiError, UnifoldClient } from '@unifold/shared'
import { create } from 'zustand'

/** `checking`：页面刚打开，正在向服务器确认会话 Cookie 是否仍有效。 */
export type AuthPhase = 'checking' | 'anonymous' | 'totp' | 'authenticated'

interface AuthState {
  phase: AuthPhase
  username: string | null
  totpTicket: string | null
  beginTotp: (ticket: string, username: string) => void
  authenticate: (username: string) => void
  reset: () => void
  signOut: () => Promise<void>
  checkSession: () => Promise<void>
}

/** 断网或 5xx 时，隔这么久再问一次服务器。 */
const SESSION_RETRY_DELAY_MS = 2000

let pendingCheck: Promise<void> | null = null

function isRejected(error: unknown): boolean {
  return error instanceof UnifoldApiError && (error.status === 401 || error.status === 403)
}

/**
 * 浏览器端不保存任何登录标记或令牌：会话令牌只在 httpOnly Cookie 里，
 * 每次打开页面都调 `GET /api/v1/auth/session` 决定登录态。
 */
export const useAuthStore = create<AuthState>()((set) => ({
  phase: 'checking',
  username: null,
  totpTicket: null,
  beginTotp: (totpTicket, username) => set({ phase: 'totp', totpTicket, username }),
  authenticate: (username) => set({ phase: 'authenticated', username, totpTicket: null }),
  reset: () => set({ phase: 'anonymous', username: null, totpTicket: null }),
  signOut: async () => {
    try {
      await api.logout()
    } catch {
      // Cookie 可能已失效，清空本地状态即可。
    }
    set({ phase: 'anonymous', username: null, totpTicket: null })
  },
  checkSession: () => {
    if (pendingCheck) return pendingCheck
    const run = async () => {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          const payload = await api.getSession()
          set({ phase: 'authenticated', username: payload.username, totpTicket: null })
          return
        } catch (error) {
          if (isRejected(error)) break
          if (attempt === 0) await new Promise((resolve) => setTimeout(resolve, SESSION_RETRY_DELAY_MS))
        }
      }
      set({ phase: 'anonymous', username: null })
    }
    pendingCheck = run().finally(() => {
      pendingCheck = null
    })
    return pendingCheck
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
