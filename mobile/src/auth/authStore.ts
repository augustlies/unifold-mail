/**
 * 归一（Unifold）安卓登录状态机（Zustand）：`checking` 启动读安全存储校验会话 →
 * `anonymous` / `totp_required` / `authenticated`。JWT 过期由 `UnifoldTransport` 自动
 * refresh，新令牌经 `onSessionUpdate` 写回 SecureStore；401/403 或登出清空凭据。
 * 存储写入/清除走同一条串行链，并用会话代次丢弃登出后晚到的回写；不打日志、不存密码。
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

export interface AuthDeps {
  fetch: typeof globalThis.fetch;
  load: () => Promise<StoredSession | null>;
  save: (session: StoredSession) => Promise<void>;
  clear: () => Promise<void>;
  retryDelayMs: number;
}

export interface AuthState {
  phase: AuthPhase;
  serverUrl: string;
  username: string;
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
  if (step === 'totp') return cause.code === 'INVALID_TOTP' || cause.status === 401 ? 'login.invalidCode' : 'login.errorGeneric';
  return cause.status === 401 ? 'login.invalidCredentials' : 'login.errorGeneric';
}

const defaultDeps: AuthDeps = {
  fetch: expoFetch as unknown as typeof globalThis.fetch,
  load: loadStoredSession,
  save: saveStoredSession,
  clear: clearStoredSession,
  retryDelayMs: 2000,
};

export function createAuthStore(overrides: Partial<AuthDeps> = {}): AuthStore {
  const deps: AuthDeps = { ...defaultDeps, ...overrides };
  let ticket: string | null = null; // 两步验证票据只留在内存里（5 分钟过期），不写安全存储。
  let generation = 0; // 会话代次：登出/清凭据 +1，晚到的刷新回写据此作废。
  let request = 0;
  let queue: Promise<void> = Promise.resolve(); // 存储写入/清除的唯一串行链。

  function enqueue(task: () => Promise<void>): Promise<void> {
    const run = queue.then(task, task);
    queue = run.catch(() => undefined);
    return run;
  }

  return create<AuthState>((set, get) => {
    /** 落盘一条会话；代次变了（已登出）就丢弃，写到一半登出的再补一次清除。 */
    async function saveSession(tokens: TokenSet, gen: number): Promise<void> {
      const { serverUrl, username } = get();
      if (!serverUrl || !username || gen !== generation) return;
      const session = { serverUrl, username, accessToken: tokens.accessToken, refreshToken: tokens.refreshToken };
      try {
        await enqueue(async () => {
          if (gen !== generation) return;
          await deps.save(session);
          if (gen !== generation) await deps.clear();
        });
      } catch {
        // 写入失败不影响本次登录，下次打开 App 会要求重新登录。
      }
    }

    async function forget(): Promise<void> {
      ticket = null;
      const gen = ++generation;
      ++request;
      const clearing = enqueue(() => deps.clear());
      set({ phase: 'anonymous', client: null, busy: false, offline: false, error: null });
      try {
        await clearing;
      } catch {
        if (gen === generation) set({ error: 'login.errorGeneric' });
      }
    }

    function makeClient(session: { serverUrl: string } & Partial<TokenSet>, gen = generation): UnifoldClient {
      return new UnifoldClient({
        baseUrl: session.serverUrl,
        fetch: deps.fetch,
        token: session.accessToken,
        refreshToken: session.refreshToken,
        // 刷新换到新令牌 → 串行写回 SecureStore；刷新后仍 401/403 → 清凭据回登录页。
        onSessionUpdate: (next) => void saveSession(next, gen),
        onUnauthorized: () => {
          if (gen === generation && get().phase === 'authenticated') void forget();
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
        const gen = ++generation;
        const check = ++request;
        const current = () => gen === generation && check === request;
        ticket = null;
        set({ phase: 'checking', client: null, error: null, busy: false, offline: false });
        const stored = await queue.then(() => deps.load()).catch(() => null);
        if (!current()) return;
        if (!stored) return set({ phase: 'anonymous', client: null, serverUrl: '', username: '' });
        const client = makeClient(stored, gen);
        set({ serverUrl: stored.serverUrl, username: stored.username, client });
        // 有 refresh token 的本地会话可以安全地离线恢复：先显示缓存和导航，
        // 再确认令牌；没有续期能力的旧会话仍等服务端确认后再展示邮件。
        if (stored.refreshToken && stored.username) set({ phase: 'authenticated', offline: true });
        for (let attempt = 0; attempt < 2; attempt += 1) {
          if (attempt > 0) await new Promise<void>((resolve) => setTimeout(resolve, deps.retryDelayMs));
          if (!current()) return;
          try {
            await client.getSession();
            if (!current()) return;
            return set({ phase: 'authenticated', offline: false });
          } catch (cause) {
            if (!current()) return;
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
        const gen = ++generation;
        ++request;
        ticket = null;
        const base = normalizeServerUrl(serverUrl);
        const name = username.trim();
        if (!isSupportedServerUrl(base)) return set({ phase: 'anonymous', client: null, busy: false, offline: false, error: 'mobile.login.serverUrlInvalid' });
        set({ phase: 'anonymous', client: null, busy: true, error: null, serverUrl: base, username: name, offline: false });
        const client = makeClient({ serverUrl: base }, gen);
        try {
          const payload = await client.login({ username: name, password, client: 'mobile' });
          if (gen !== generation) return;
          if (payload.require_totp) {
            ticket = payload.totp_ticket ?? null;
            if (!ticket) return set({ busy: false, client: null, error: 'login.errorGeneric' });
            return set({ phase: 'totp_required', client, busy: false });
          }
          if (!payload.access_token) return set({ busy: false, client: null, error: 'login.errorGeneric' });
          await saveSession({ accessToken: payload.access_token, refreshToken: payload.refresh_token }, gen);
          if (gen === generation) set({ phase: 'authenticated', client, busy: false });
        } catch (cause) {
          if (gen === generation) set({ phase: 'anonymous', busy: false, client: null, error: describeError(cause, 'login') });
        }
      },
      async verifyTotp(code, recovery) {
        if (get().busy) return;
        const client = get().client;
        if (!client || !ticket) return set({ phase: 'anonymous', client: null, error: 'login.ticketExpired' });
        const gen = generation;
        set({ busy: true, error: null });
        try {
          const payload = await client.verifyTOTP({
            totp_ticket: ticket,
            client: 'mobile',
            code: recovery ? code.trim().toUpperCase() : code.replace(/\D/g, ''),
          });
          if (gen !== generation) return;
          if (!payload.access_token) return set({ busy: false, error: 'login.errorGeneric' });
          await saveSession({ accessToken: payload.access_token, refreshToken: payload.refresh_token }, gen);
          if (gen !== generation) return;
          ticket = null;
          set({ phase: 'authenticated', busy: false, offline: false });
        } catch (cause) {
          if (gen !== generation) return;
          if (cause instanceof UnifoldApiError && cause.code === 'TOTP_TICKET_INVALID') ticket = null;
          set({ busy: false, error: describeError(cause, 'totp') });
        }
      },
      backToAccount() {
        ++generation;
        ++request;
        ticket = null;
        set({ phase: 'anonymous', client: null, busy: false, error: null });
      },
      async logout() {
        const client = get().client;
        const clearing = forget();
        try {
          await client?.logout();
        } catch {
          // 断网也照常本地登出：先清本地凭据，服务端会话到期自然失效。
        }
        await clearing;
      },
      clearError() {
        set({ error: null });
      },
    };
  });
}

export const useAuthStore = createAuthStore();
