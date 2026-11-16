/**
 * 归一（Unifold）安卓登录状态机（Zustand）。
 *
 * `checking` 启动读安全存储并校验会话 → `anonymous` / `totp_required` / `authenticated`。
 * JWT（15 分钟）过期由 `UnifoldTransport` 自动 `POST /api/v1/auth/refresh`，新令牌经
 * `onSessionUpdate` 写回 SecureStore；服务端吊销或改密后 `GET /api/v1/auth/session` 回
 * 401/403 即清空凭据回登录页。断网重试 1 次后若本地仍有 refreshToken 与用户名则保留离线
 * 已登录态。本文件不打日志，也不持久化密码、动态码或令牌明文。
 */
import { UnifoldApiError, UnifoldClient } from '@unifold/shared';
import { fetch as expoFetch } from 'expo/fetch';
import { create, type StoreApi, type UseBoundStore } from 'zustand';

import {
  clearStoredSession,
  isSupportedServerUrl,
  loadStoredSession,
  normalizeServerUrl,
  saveStoredSession,
  type StoredSession,
} from './secureSession';

export type AuthPhase = 'checking' | 'anonymous' | 'totp_required' | 'authenticated';

/** 失败时给界面用的词典键（不含凭据，也不落日志）。 */
export type AuthErrorKey =
  | 'login.invalidCredentials'
  | 'login.invalidCode'
  | 'login.ticketExpired'
  | 'login.rateLimited'
  | 'login.networkError'
  | 'login.errorGeneric'
  | 'mobile.login.serverUrlInvalid';

/** 可替换的运行时依赖（测试与预览注入假存储 / 假网络）。 */
export interface AuthDeps {
  fetch: typeof globalThis.fetch;
  load: () => Promise<StoredSession | null>;
  save: (session: StoredSession) => Promise<void>;
  clear: () => Promise<void>;
  retryDelayMs: number;
}

export interface AuthState {
  phase: AuthPhase;
  /** 服务器地址（去掉末尾斜杠）与用户名：登出后保留用于预填。 */
  serverUrl: string;
  username: string;
  /** 断网时保留的离线已登录态。 */
  offline: boolean;
  busy: boolean;
  error: AuthErrorKey | null;
  client: UnifoldClient | null;
  checkSession: () => Promise<void>;
  login: (input: { serverUrl: string; username: string; password: string }) => Promise<void>;
  verifyTotp: (code: string, recovery: boolean) => Promise<void>;
  backToAccount: () => void;
  logout: () => Promise<void>;
  clearError: () => void;
}

export type AuthStore = UseBoundStore<StoreApi<AuthState>>;
type TokenSet = { accessToken: string; refreshToken?: string };

/** 登录/验证失败 → 词典键；非 API 错误（网络层）一律按断网处理。 */
function describeError(cause: unknown, step: 'login' | 'totp'): AuthErrorKey {
  if (!(cause instanceof UnifoldApiError)) return 'login.networkError';
  if (cause.status === 429) return 'login.rateLimited';
  if (cause.code === 'TOTP_TICKET_INVALID') return 'login.ticketExpired';
  if (step === 'totp') {
    return cause.code === 'INVALID_TOTP' || cause.status === 401 ? 'login.invalidCode' : 'login.errorGeneric';
  }
  return cause.status === 401 ? 'login.invalidCredentials' : 'login.errorGeneric';
}

/** 默认依赖：`expo/fetch`（原生网络栈）+ SecureStore。 */
const defaultDeps: AuthDeps = {
  fetch: expoFetch as unknown as typeof globalThis.fetch,
  load: loadStoredSession,
  save: saveStoredSession,
  clear: clearStoredSession,
  retryDelayMs: 2000,
};

/** 造一个登录状态机；`overrides` 只给测试与预览用。 */
export function createAuthStore(overrides: Partial<AuthDeps> = {}): AuthStore {
  const deps: AuthDeps = { ...defaultDeps, ...overrides };
  let ticket: string | null = null; // 两步验证票据只留在内存里（5 分钟过期），不写安全存储。

  return create<AuthState>((set, get) => {
    async function saveSession(tokens: TokenSet): Promise<void> {
      const { serverUrl, username } = get();
      if (!serverUrl || !username) return;
      try {
        await deps.save({ serverUrl, username, accessToken: tokens.accessToken, refreshToken: tokens.refreshToken });
      } catch {
        // 写入失败不影响本次登录，下次打开 App 会要求重新登录。
      }
    }

    async function forget(): Promise<void> {
      ticket = null;
      try {
        await deps.clear();
      } catch {
        // 清空失败也要回登录页，避免把过期令牌留在内存里。
      }
      set({ phase: 'anonymous', client: null, busy: false, offline: false, error: null });
    }

    function makeClient(session: { serverUrl: string } & Partial<TokenSet>): UnifoldClient {
      return new UnifoldClient({
        baseUrl: session.serverUrl,
        fetch: deps.fetch,
        token: session.accessToken,
        refreshToken: session.refreshToken,
        // 刷新换到新令牌 → 立刻写回 SecureStore；刷新后仍 401/403 → 清凭据回登录页。
        onSessionUpdate: (next) => void saveSession(next),
        onUnauthorized: () => {
          if (get().phase === 'authenticated') void forget();
        },
      });
    }
    return {
      phase: 'checking',
      serverUrl: '',
      username: '',
      offline: false,
      busy: false,
      error: null,
      client: null,

      async checkSession() {
        set({ phase: 'checking', error: null, busy: false, offline: false });
        const stored = await deps.load();
        if (!stored) return set({ phase: 'anonymous', client: null, serverUrl: '', username: '' });
        set({ serverUrl: stored.serverUrl, username: stored.username });
        const client = makeClient(stored);
        set({ client });
        for (let attempt = 0; attempt < 2; attempt += 1) {
          if (attempt > 0) await new Promise<void>((resolve) => setTimeout(resolve, deps.retryDelayMs));
          try {
            await client.getSession();
            return set({ phase: 'authenticated', offline: false });
          } catch (cause) {
            if (cause instanceof UnifoldApiError && (cause.status === 401 || cause.status === 403)) {
              return forget();
            }
          }
        }
        // 有可续期的令牌就先离线可用，网络恢复后由后续卡接管同步。
        if (stored.refreshToken && stored.username) return set({ phase: 'authenticated', offline: true });
        await forget();
      },

      async login({ serverUrl, username, password }) {
        const base = normalizeServerUrl(serverUrl);
        const name = username.trim();
        if (!isSupportedServerUrl(base)) return set({ phase: 'anonymous', error: 'mobile.login.serverUrlInvalid' });
        set({ phase: 'anonymous', busy: true, error: null, serverUrl: base, username: name, offline: false });
        const client = makeClient({ serverUrl: base });
        try {
          const payload = await client.login({ username: name, password, client: 'mobile' });
          if (payload.require_totp) {
            ticket = payload.totp_ticket ?? null;
            if (!ticket) return set({ busy: false, client: null, error: 'login.errorGeneric' });
            return set({ phase: 'totp_required', client, busy: false });
          }
          if (!payload.access_token) return set({ busy: false, client: null, error: 'login.errorGeneric' });
          await saveSession({ accessToken: payload.access_token, refreshToken: payload.refresh_token });
          set({ phase: 'authenticated', client, busy: false });
        } catch (cause) {
          set({ phase: 'anonymous', busy: false, client: null, error: describeError(cause, 'login') });
        }
      },

      async verifyTotp(code, recovery) {
        const client = get().client;
        if (!client || !ticket) return set({ phase: 'anonymous', client: null, error: 'login.ticketExpired' });
        set({ busy: true, error: null });
        try {
          const payload = await client.verifyTOTP({
            totp_ticket: ticket,
            client: 'mobile',
            code: recovery ? code.trim().toUpperCase() : code.replace(/\D/g, ''),
          });
          if (!payload.access_token) return set({ busy: false, error: 'login.errorGeneric' });
          await saveSession({ accessToken: payload.access_token, refreshToken: payload.refresh_token });
          ticket = null;
          set({ phase: 'authenticated', busy: false, offline: false });
        } catch (cause) {
          if (cause instanceof UnifoldApiError && cause.code === 'TOTP_TICKET_INVALID') ticket = null;
          set({ busy: false, error: describeError(cause, 'totp') });
        }
      },

      backToAccount() {
        ticket = null;
        set({ phase: 'anonymous', client: null, busy: false, error: null });
      },

      async logout() {
        set({ busy: true });
        try {
          await get().client?.logout();
        } catch {
          // 断网也照常本地登出：先清本地凭据，服务端会话到期自然失效。
        }
        await forget();
      },

      clearError() {
        set({ error: null });
      },
    };
  });
}

/** App 全局唯一的登录状态机。 */
export const useAuthStore = createAuthStore();
