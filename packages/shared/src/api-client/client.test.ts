import { describe, expect, it, vi } from 'vitest';
import { UnifoldApiError, UnifoldClient, type Account, type DiscoveryConfig } from './index';

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response;
}

function mockFetch(...responses: Array<{ body: unknown; status?: number }>) {
  let index = 0;
  return vi.fn<typeof fetch>(async () => {
    const item = responses[Math.min(index, responses.length - 1)];
    index += 1;
    if (!item) throw new Error('no mocked response left');
    return jsonResponse(item.body, item.status ?? 200);
  });
}

const session = {
  require_totp: false,
  client: 'web' as const,
  expires_at: 1_700_000_000_000,
  csrf_token: 'csrf-from-login',
};

const account: Account = {
  id: '6f1c2d3e-4a5b-4c6d-8e9f-0a1b2c3d4e5f',
  user_id: '11111111-2222-3333-4444-555555555555',
  email_address: 'me@163.com',
  display_name: '网易邮箱',
  color: '#E60012',
  provider_code: 'netease-163',
  auth_type: 'password',
  imap_host: 'imap.163.com',
  imap_port: 993,
  imap_security: 'tls',
  imap_username: 'me@163.com',
  send_imap_id: true,
  receive_only: false,
  smtp_host: 'smtp.163.com',
  smtp_port: 465,
  smtp_security: 'tls',
  smtp_username: 'me@163.com',
  key_version: 1,
  sync_days: 30,
  sync_enabled: true,
  status: 'active',
  last_error: '',
  last_synced_at: 0,
  created_at: 1_700_000_000_000,
  updated_at: 1_700_000_000_000,
};

const discovery: DiscoveryConfig = {
  email_address: 'me@school.example.edu.cn',
  domain: 'ecut.edu.cn',
  provider_code: 'tencent-exmail',
  source: 'mx',
  imap: { host: 'imap.exmail.qq.com', port: 993, security: 'tls', username: 'me@school.example.edu.cn' },
  smtp: { host: 'smtp.exmail.qq.com', port: 465, security: 'tls', username: 'me@school.example.edu.cn' },
  send_imap_id: false,
  guide: {
    title_zh: '如何获取授权码',
    steps_zh: ['登录网页版邮箱', '开启 IMAP 并生成授权码'],
    title_en: 'How to get an app password',
    steps_en: ['Sign in to webmail', 'Enable IMAP and create a password'],
  },
};

describe('UnifoldClient', () => {
  it('logs in with JSON credentials and the cookie session flag', async () => {
    const calls = mockFetch({ body: { data: session, error: null } });
    const client = new UnifoldClient({ baseUrl: 'https://mail.example.com/', fetch: calls });

    const result = await client.login({ username: 'admin', password: 'hunter2' });

    expect(result.require_totp).toBe(false);
    expect(calls).toHaveBeenCalledTimes(1);
    const [url, init] = calls.mock.calls[0]!;
    expect(url).toBe('https://mail.example.com/api/v1/auth/login');
    expect(init?.method).toBe('POST');
    expect(init?.credentials).toBe('include');
    expect(JSON.parse(String(init?.body))).toEqual({ username: 'admin', password: 'hunter2' });
  });

  it('verifies a TOTP ticket and keeps the returned access token', async () => {
    const calls = mockFetch(
      { body: { data: { require_totp: true, totp_ticket: 'ticket-1' }, error: null } },
      {
        body: {
          data: { require_totp: false, client: 'mobile', expires_at: 2, access_token: 'access-2' },
          error: null,
        },
      },
    );
    const client = new UnifoldClient({ baseUrl: 'https://mail.example.com', fetch: calls });

    const challenge = await client.login({ username: 'admin', password: 'hunter2' });
    expect(challenge.require_totp).toBe(true);

    const verified = await client.verifyTOTP({ totp_ticket: challenge.totp_ticket!, code: '123456' });
    expect(verified.access_token).toBe('access-2');
    expect(JSON.parse(String(calls.mock.calls[1]![1]?.body))).toEqual({
      totp_ticket: 'ticket-1',
      code: '123456',
    });
  });

  it('unwraps the autodiscover config from the data envelope', async () => {
    const calls = mockFetch({ body: { data: { config: discovery }, error: null } });
    const client = new UnifoldClient({ fetch: calls });

    const config = await client.autodiscover('me@school.example.edu.cn');

    expect(config.provider_code).toBe('tencent-exmail');
    expect(config.source).toBe('mx');
    expect(calls.mock.calls[0]![0]).toBe('/api/v1/accounts/autodiscover');
  });

  it('parses the account list without any credential fields', async () => {
    const calls = mockFetch({ body: { data: { accounts: [account], total: 1 }, error: null } });
    const client = new UnifoldClient({ fetch: calls });

    const list = await client.listAccounts();

    expect(list.total).toBe(1);
    expect(list.accounts[0]?.email_address).toBe('me@163.com');
    expect(Object.keys(list.accounts[0] ?? {})).not.toContain('encrypted_credential');
    expect(Object.keys(list.accounts[0] ?? {})).not.toContain('encrypted_dek');
  });

  it('sends X-CSRF-Token on unsafe methods when a token is known', async () => {
    const calls = mockFetch({
      body: { data: { acknowledged: true, master_key_unbacked_up: false }, error: null },
    });
    const client = new UnifoldClient({ fetch: calls, csrfToken: 'csrf-9' });

    await client.ackMasterKeyBackup();

    const headers = calls.mock.calls[0]![1]?.headers as Record<string, string>;
    expect(headers['X-CSRF-Token']).toBe('csrf-9');
  });

  it('refreshes once on 401 and retries with the new bearer token', async () => {
    const calls = mockFetch(
      { body: { data: null, error: { code: 'UNAUTHORIZED', message: 'expired' } }, status: 401 },
      {
        body: {
          data: {
            require_totp: false,
            client: 'mobile',
            expires_at: 2,
            access_token: 'fresh-token',
            refresh_token: 'rt-2',
          },
          error: null,
        },
      },
      { body: { data: { accounts: [], total: 0 }, error: null } },
    );
    const client = new UnifoldClient({
      baseUrl: 'https://mail.example.com',
      fetch: calls,
      refreshToken: 'rt-1',
    });

    const list = await client.listAccounts();

    expect(list.total).toBe(0);
    expect(calls).toHaveBeenCalledTimes(3);
    expect(calls.mock.calls[1]![0]).toBe('https://mail.example.com/api/v1/auth/refresh');
    expect(JSON.parse(String(calls.mock.calls[1]![1]?.body))).toEqual({ refresh_token: 'rt-1' });
    const retryHeaders = calls.mock.calls[2]![1]?.headers as Record<string, string>;
    expect(retryHeaders.Authorization).toBe('Bearer fresh-token');
  });

  it('surfaces the backend error code and status', async () => {
    const calls = mockFetch({
      body: { data: null, error: { code: 'RATE_LIMITED', message: 'too many attempts' } },
      status: 429,
    });
    const client = new UnifoldClient({ fetch: calls });

    await expect(client.login({ username: 'admin', password: 'bad' })).rejects.toMatchObject({
      code: 'RATE_LIMITED',
      status: 429,
    });
    await expect(client.login({ username: 'admin', password: 'bad' })).rejects.toBeInstanceOf(
      UnifoldApiError,
    );
  });
});
