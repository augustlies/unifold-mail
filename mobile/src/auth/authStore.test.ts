import { createAuthStore, type AuthDeps } from './authStore';
import type { StoredSession } from './secureSession';

const BASE = 'https://mail.example.test';
const STORED: StoredSession = {
  serverUrl: BASE,
  username: 'ada',
  accessToken: 'stored-access',
  refreshToken: 'stored-refresh',
};

function ok(data: unknown): Response {
  return new Response(JSON.stringify({ data }), { status: 200, headers: { 'Content-Type': 'application/json' } });
}

function fail(code: string, status: number): Response {
  return new Response(JSON.stringify({ error: { code, message: code } }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const SESSION = { username: 'ada', role: 'owner', expires_at: '2030-01-01T00:00:00Z' };

interface Harness {
  store: ReturnType<typeof createAuthStore>;
  saved: StoredSession[];
  cleared: jest.Mock;
  paths: string[];
  bodies: Array<Record<string, unknown> | undefined>;
}

/** 造一个带假网络 / 假安全存储的状态机；handler 按路径回答。 */
function harness(handler: (path: string, body?: Record<string, unknown>) => Response, stored: StoredSession | null = null): Harness {
  const saved: StoredSession[] = [];
  const cleared = jest.fn();
  const paths: string[] = [];
  const bodies: Array<Record<string, unknown> | undefined> = [];
  const fakeFetch = async (url: string, init?: { body?: string }) => {
    const path = url.replace(BASE, '');
    const body = init?.body ? (JSON.parse(init.body) as Record<string, unknown>) : undefined;
    paths.push(path);
    bodies.push(body);
    return handler(path, body);
  };
  const deps: Partial<AuthDeps> = {
    fetch: fakeFetch as unknown as typeof globalThis.fetch,
    load: async () => stored,
    save: async (session) => {
      saved.push(session);
    },
    clear: async () => {
      cleared();
    },
    retryDelayMs: 0,
  };
  return { store: createAuthStore(deps), saved, cleared, paths, bodies };
}

describe('authStore 启动校验会话', () => {
  it('没有存储会话时直接进入 anonymous', async () => {
    const { store, paths } = harness(() => ok(SESSION));
    await store.getState().checkSession();
    expect(store.getState().phase).toBe('anonymous');
    expect(paths).toEqual([]);
  });

  it('存储会话有效时进入 authenticated 并保留用户名与地址', async () => {
    const { store, paths } = harness(() => ok(SESSION), STORED);
    await store.getState().checkSession();
    expect(paths).toEqual(['/api/v1/auth/session']);
    expect(store.getState()).toMatchObject({ phase: 'authenticated', offline: false, username: 'ada', serverUrl: BASE });
  });

  it('本地会话先恢复首页，服务端确认在后台完成', async () => {
    let resolveSession: (response: Response) => void = () => {};
    const remoteCheck = new Promise<Response>((resolve) => { resolveSession = resolve; });
    const store = createAuthStore({
      fetch: (() => remoteCheck) as unknown as typeof globalThis.fetch,
      load: async () => STORED,
      save: async () => {},
      clear: async () => {},
      retryDelayMs: 0,
    });

    let checkFinished = false;
    const checking = store.getState().checkSession().then(() => { checkFinished = true; });
    await new Promise<void>((resolve) => setTimeout(resolve, 0));

    expect(checkFinished).toBe(false);
    expect(store.getState()).toMatchObject({ phase: 'authenticated', offline: true, username: 'ada' });

    resolveSession(ok(SESSION));
    await checking;
    expect(store.getState()).toMatchObject({ phase: 'authenticated', offline: false });
  });

  it('没有续期令牌时，在服务端确认前不显示已缓存的邮件', async () => {
    let resolveSession: (response: Response) => void = () => {};
    const remoteCheck = new Promise<Response>((resolve) => { resolveSession = resolve; });
    const store = createAuthStore({
      fetch: (() => remoteCheck) as unknown as typeof globalThis.fetch,
      load: async () => ({ ...STORED, refreshToken: undefined }), save: async () => {}, clear: async () => {}, retryDelayMs: 0,
    });
    const checking = store.getState().checkSession();
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(store.getState().phase).toBe('checking');
    resolveSession(ok(SESSION));
    await checking;
    expect(store.getState()).toMatchObject({ phase: 'authenticated', offline: false });
  });

  it('服务端 403（会话被吊销）时清空凭据回到 anonymous', async () => {
    const { store, cleared } = harness(() => fail('FORBIDDEN', 403), STORED);
    await store.getState().checkSession();
    expect(store.getState().phase).toBe('anonymous');
    expect(store.getState().client).toBeNull();
    expect(cleared).toHaveBeenCalledTimes(1);
  });

  it('短令牌过期时自动 refresh，并把新令牌写回安全存储', async () => {
    let sessionCalls = 0;
    const { store, saved, paths } = harness((path) => {
      if (path === '/api/v1/auth/refresh') return ok({ access_token: 'fresh-access', refresh_token: 'fresh-refresh' });
      sessionCalls += 1;
      return sessionCalls === 1 ? fail('UNAUTHORIZED', 401) : ok(SESSION);
    }, STORED);

    await store.getState().checkSession();
    expect(paths).toEqual(['/api/v1/auth/session', '/api/v1/auth/refresh', '/api/v1/auth/session']);
    expect(store.getState().phase).toBe('authenticated');
    expect(saved).toEqual([{ serverUrl: BASE, username: 'ada', accessToken: 'fresh-access', refreshToken: 'fresh-refresh' }]);
  });

  it('断网重试 1 次后仍失败，但本地有 refreshToken 时保留离线已登录态', async () => {
    let calls = 0;
    const { store, paths } = harness(() => {
      calls += 1;
      throw new TypeError('Network request failed');
    }, STORED);

    await store.getState().checkSession();
    expect(calls).toBe(2);
    expect(paths).toHaveLength(2);
    expect(store.getState()).toMatchObject({ phase: 'authenticated', offline: true });
  });

  it('断网且没有 refreshToken 时清空凭据回到 anonymous', async () => {
    const { store, cleared } = harness(() => {
      throw new TypeError('Network request failed');
    }, { ...STORED, refreshToken: undefined });

    await store.getState().checkSession();
    expect(store.getState().phase).toBe('anonymous');
    expect(cleared).toHaveBeenCalledTimes(1);
  });
});

describe('authStore 登录与两步验证', () => {
  it('第一步成功（无需 TOTP）时进入 authenticated 并保存令牌', async () => {
    const { store, saved, bodies } = harness((path) =>
      path === '/api/v1/auth/login' ? ok({ access_token: 'a1', refresh_token: 'r1' }) : ok(SESSION),
    );

    await store.getState().login({ serverUrl: `${BASE}/`, username: ' ada ', password: 'correct horse' });

    expect(store.getState()).toMatchObject({ phase: 'authenticated', serverUrl: BASE, username: 'ada', busy: false });
    expect(bodies[0]).toMatchObject({ username: 'ada', password: 'correct horse', client: 'mobile' });
    expect(saved).toEqual([{ serverUrl: BASE, username: 'ada', accessToken: 'a1', refreshToken: 'r1' }]);
  });

  it('服务端要求两步验证时进入 totp_required，验证通过后才保存令牌', async () => {
    const { store, saved } = harness((path) => {
      if (path === '/api/v1/auth/login') return ok({ require_totp: true, totp_ticket: 'ticket-1' });
      return ok({ access_token: 'a2', refresh_token: 'r2' });
    });

    await store.getState().login({ serverUrl: BASE, username: 'ada', password: 'pw' });
    expect(store.getState().phase).toBe('totp_required');
    expect(saved).toEqual([]);

    await store.getState().verifyTotp('123 456', false);
    expect(store.getState().phase).toBe('authenticated');
    expect(saved).toEqual([{ serverUrl: BASE, username: 'ada', accessToken: 'a2', refreshToken: 'r2' }]);
  });

  it('恢复码按 8 位字母数字提交（去空格、转大写）', async () => {
    const { store, bodies } = harness((path) =>
      path === '/api/v1/auth/login' ? ok({ require_totp: true, totp_ticket: 'ticket-2' }) : ok({ access_token: 'a3' }),
    );

    await store.getState().login({ serverUrl: BASE, username: 'ada', password: 'pw' });
    await store.getState().verifyTotp(' ab12-cd34 ', true);
    expect(bodies[1]).toMatchObject({ totp_ticket: 'ticket-2', client: 'mobile', code: 'AB12-CD34' });
  });

  it('账号密码错误时回到 anonymous 并给出词典键', async () => {
    const { store } = harness(() => fail('INVALID_CREDENTIALS', 401));
    await store.getState().login({ serverUrl: BASE, username: 'ada', password: 'nope' });
    expect(store.getState()).toMatchObject({ phase: 'anonymous', error: 'login.invalidCredentials', busy: false });
  });

  it('动态码错误时留在 totp_required 并给出词典键', async () => {
    const { store } = harness((path) =>
      path === '/api/v1/auth/login' ? ok({ require_totp: true, totp_ticket: 'ticket-3' }) : fail('INVALID_TOTP', 401),
    );

    await store.getState().login({ serverUrl: BASE, username: 'ada', password: 'pw' });
    await store.getState().verifyTotp('000000', false);
    expect(store.getState()).toMatchObject({ phase: 'totp_required', error: 'login.invalidCode' });
  });

  it('服务器地址不是 http/https 时不发请求，只报地址错误', async () => {
    const { store, paths } = harness(() => ok(SESSION));
    await store.getState().login({ serverUrl: 'mail.example.test', username: 'ada', password: 'pw' });
    expect(paths).toEqual([]);
    expect(store.getState()).toMatchObject({ phase: 'anonymous', error: 'mobile.login.serverUrlInvalid' });
  });

  it('登出会清空本地凭据并回到 anonymous', async () => {
    const { store, cleared } = harness((path) =>
      path === '/api/v1/auth/login' ? ok({ access_token: 'a4' }) : ok({ revoked: true }),
    );

    await store.getState().login({ serverUrl: BASE, username: 'ada', password: 'pw' });
    await store.getState().logout();
    expect(store.getState()).toMatchObject({ phase: 'anonymous', client: null, busy: false });
    expect(cleared).toHaveBeenCalledTimes(1);
  });
});

describe('authStore 凭据清理与晚到回写', () => {
  /** 等到条件成立（最多 50 个宏任务），避免依赖微任务顺序。 */
  async function until(check: () => boolean): Promise<void> {
    for (let i = 0; i < 50 && !check(); i += 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
  }

  it('登出后晚到的令牌写入会被丢弃，并在写完后补一次清除', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const saved: StoredSession[] = [];
    const cleared = jest.fn();
    const store = createAuthStore({
      fetch: (async () => ok({ access_token: 'late-access', refresh_token: 'late-refresh' })) as unknown as typeof globalThis.fetch,
      load: async () => null,
      save: async (session) => {
        saved.push(session);
        await gate;
      },
      clear: async () => {
        cleared();
      },
      retryDelayMs: 0,
    });

    const login = store.getState().login({ serverUrl: BASE, username: 'ada', password: 'pw' });
    await until(() => saved.length === 1);
    const logout = store.getState().logout();
    release();
    await Promise.all([login, logout]);

    expect(saved).toHaveLength(1); // 写入确实发生过（晚到的那次）
    expect(cleared.mock.calls.length).toBeGreaterThanOrEqual(2); // forget 一次 + 写后补清一次
    expect(store.getState()).toMatchObject({ phase: 'anonymous', client: null, busy: false });
  });

  it('清除失败时仍回 anonymous，但把错误显示出来', async () => {
    const store = createAuthStore({
      fetch: (async () => fail('FORBIDDEN', 403)) as unknown as typeof globalThis.fetch,
      load: async () => STORED,
      save: async () => {},
      clear: async () => {
        throw new Error('keystore delete failed');
      },
      retryDelayMs: 0,
    });

    await store.getState().checkSession();
    expect(store.getState()).toMatchObject({ phase: 'anonymous', client: null, error: 'login.errorGeneric' });
  });

  it('登出时清除失败也回 anonymous 并给出错误键', async () => {
    const store = createAuthStore({
      fetch: (async () => ok({ access_token: 'a5' })) as unknown as typeof globalThis.fetch,
      load: async () => null,
      save: async () => {},
      clear: async () => {
        throw new Error('keystore delete failed');
      },
      retryDelayMs: 0,
    });

    await store.getState().login({ serverUrl: BASE, username: 'ada', password: 'pw' });
    await store.getState().logout();
    expect(store.getState()).toMatchObject({ phase: 'anonymous', client: null, error: 'login.errorGeneric' });
  });

  it('刷新请求在途时登出、清除完成后刷新才返回，SecureStore 不会再出现令牌', async () => {
    let releaseRefresh: () => void = () => {};
    const refreshGate = new Promise<void>((resolve) => {
      releaseRefresh = resolve;
    });
    let sessionCalls = 0;
    const saved: StoredSession[] = [];
    const cleared = jest.fn();
    const store = createAuthStore({
      fetch: (async (url: string) => {
        const path = url.replace(BASE, '');
        if (path === '/api/v1/auth/refresh') {
          await refreshGate;
          return ok({ access_token: 'late-fresh-access', refresh_token: 'late-fresh-refresh' });
        }
        if (path === '/api/v1/auth/logout') return ok({ revoked: true });
        sessionCalls += 1;
        return sessionCalls === 1 ? ok(SESSION) : fail('UNAUTHORIZED', 401);
      }) as unknown as typeof globalThis.fetch,
      load: async () => STORED,
      save: async (session) => {
        saved.push(session);
      },
      clear: async () => {
        cleared();
      },
      retryDelayMs: 0,
    });

    await store.getState().checkSession();
    const inflight = store.getState().client!.getSession().catch(() => undefined);
    await until(() => sessionCalls === 2);

    await store.getState().logout();
    expect(cleared).toHaveBeenCalledTimes(1);
    expect(store.getState().phase).toBe('anonymous');

    releaseRefresh();
    await inflight;
    await new Promise<void>((resolve) => setTimeout(resolve, 0));

    expect(saved).toEqual([]);
    expect(store.getState()).toMatchObject({ phase: 'anonymous', client: null });
  });
});
