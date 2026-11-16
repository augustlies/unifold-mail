import { describe, expect, it, vi } from 'vitest';

import { UnifoldClient } from './index';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

const SESSION_OK = { data: { username: 'ada', role: 'owner', expires_at: '2030-01-01T00:00:00Z' } };
const UNAUTHORIZED = { error: { code: 'UNAUTHORIZED', message: 'token expired' } };

/** 记录请求路径，按路径回答，用来观察 401 → refresh → 重试的整条链路。 */
function transportStub() {
  const paths: string[] = [];
  const fetch = vi.fn(async (url: string) => {
    const path = url.replace('https://mail.example.test', '');
    paths.push(path);
    if (path === '/api/v1/auth/refresh') {
      return json({ data: { access_token: 'new-access', refresh_token: 'new-refresh' } });
    }
    if (path === '/api/v1/auth/session') {
      return paths.filter((item) => item === path).length === 1 ? json(UNAUTHORIZED, 401) : json(SESSION_OK);
    }
    throw new Error(`unexpected request: ${path}`);
  });
  return { paths, fetch: fetch as unknown as typeof globalThis.fetch };
}

describe('UnifoldTransport.onSessionUpdate（安卓短令牌自动续期回写）', () => {
  it('401 触发 refresh 后回调新令牌，并把重试的请求正常返回', async () => {
    const stub = transportStub();
    const onSessionUpdate = vi.fn();
    const client = new UnifoldClient({
      baseUrl: 'https://mail.example.test',
      fetch: stub.fetch,
      token: 'old-access',
      refreshToken: 'old-refresh',
      onSessionUpdate,
    });

    await expect(client.getSession()).resolves.toMatchObject({ username: 'ada' });
    expect(stub.paths).toEqual(['/api/v1/auth/session', '/api/v1/auth/refresh', '/api/v1/auth/session']);
    expect(onSessionUpdate).toHaveBeenCalledTimes(1);
    expect(onSessionUpdate).toHaveBeenCalledWith({ accessToken: 'new-access', refreshToken: 'new-refresh' });
  });

  it('并发请求只刷新一次，回调也只触发一次（single-flight）', async () => {
    const stub = transportStub();
    const onSessionUpdate = vi.fn();
    const client = new UnifoldClient({
      baseUrl: 'https://mail.example.test',
      fetch: stub.fetch,
      token: 'old-access',
      refreshToken: 'old-refresh',
      onSessionUpdate,
    });

    await Promise.all([client.getSession(), client.getSession()]);
    expect(stub.paths.filter((path) => path === '/api/v1/auth/refresh')).toHaveLength(1);
    expect(onSessionUpdate).toHaveBeenCalledTimes(1);
  });

  it('未发生刷新时不触发回调（老调用方零影响）', async () => {
    const onSessionUpdate = vi.fn();
    const client = new UnifoldClient({
      baseUrl: 'https://mail.example.test',
      fetch: async () => json(SESSION_OK),
      token: 'valid-access',
      onSessionUpdate,
    });

    await client.getSession();
    expect(onSessionUpdate).not.toHaveBeenCalled();
  });

  it('没有 refreshToken 的 401 直接抛错，不回调也不重试', async () => {
    const onSessionUpdate = vi.fn();
    const client = new UnifoldClient({
      baseUrl: 'https://mail.example.test',
      fetch: async () => json(UNAUTHORIZED, 401),
      token: 'expired-access',
      onSessionUpdate,
    });

    await expect(client.getSession()).rejects.toMatchObject({ status: 401 });
    expect(onSessionUpdate).not.toHaveBeenCalled();
  });
});
