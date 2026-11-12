import { describe, expect, it, vi } from 'vitest';
import {
  UnifoldClient,
  listOAuth2Providers,
  startOAuth2Authorize,
  type OAuth2AuthorizeRequest,
} from './index';
import type { M3Transport } from './m3-actions';

function jsonResponse(body: unknown, status = 200): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
}

function mockFetch(body: unknown, status = 200) {
  return vi.fn<typeof fetch>(async () => jsonResponse(body, status));
}

function lastCall(calls: ReturnType<typeof mockFetch>) {
  const [url, init] = calls.mock.calls[calls.mock.calls.length - 1]!;
  const body = init?.body === undefined ? undefined : JSON.parse(String(init.body));
  return { url: String(url), method: init?.method, body };
}

describe('listOAuth2Providers', () => {
  it('GETs /api/v1/accounts/oauth2/providers and unwraps providers', async () => {
    const calls = mockFetch({ data: { providers: ['google', 'microsoft'] }, error: null });
    const client = new UnifoldClient({ baseUrl: 'https://mail.example.com/', fetch: calls, csrfToken: 'c1' });

    const res = await client.listOAuth2Providers();

    expect(res).toEqual({ providers: ['google', 'microsoft'] });
    const call = lastCall(calls);
    expect(call.url).toBe('https://mail.example.com/api/v1/accounts/oauth2/providers');
    expect(call.method).toBe('GET');
    expect(call.body).toBeUndefined();
  });

  it('works with standalone helper on M3Transport', async () => {
    const get = vi.fn(async () => ({ providers: ['google' as const] }));
    const transport = { get, post: vi.fn(), patch: vi.fn(), delete: vi.fn() } as unknown as M3Transport;

    await expect(listOAuth2Providers(transport)).resolves.toEqual({ providers: ['google'] });
    expect(get).toHaveBeenCalledWith('/api/v1/accounts/oauth2/providers');
  });
});

describe('startOAuth2Authorize', () => {
  it('POSTs /api/v1/accounts/oauth2/authorize with body and unwraps authorize_url', async () => {
    const calls = mockFetch({
      data: { authorize_url: 'https://accounts.google.com/o/oauth2/v2/auth?state=s1' },
      error: null,
    });
    const client = new UnifoldClient({ baseUrl: 'https://mail.example.com', fetch: calls, csrfToken: 'c1' });
    const input: OAuth2AuthorizeRequest = {
      provider: 'google',
      email_address: 'alice@gmail.com',
      display_name: 'Alice',
    };

    const res = await client.startOAuth2Authorize(input);

    expect(res).toEqual({ authorize_url: 'https://accounts.google.com/o/oauth2/v2/auth?state=s1' });
    const call = lastCall(calls);
    expect(call.url).toBe('https://mail.example.com/api/v1/accounts/oauth2/authorize');
    expect(call.method).toBe('POST');
    expect(call.body).toEqual(input);
  });

  it('works with standalone helper without display_name', async () => {
    const post = vi.fn(async () => ({ authorize_url: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize' }));
    const transport = { get: vi.fn(), post, patch: vi.fn(), delete: vi.fn() } as unknown as M3Transport;
    const input: OAuth2AuthorizeRequest = {
      provider: 'microsoft',
      email_address: 'bob@outlook.com',
    };

    const res = await startOAuth2Authorize(transport, input);
    expect(res.authorize_url).toContain('login.microsoftonline.com');
    expect(post).toHaveBeenCalledWith('/api/v1/accounts/oauth2/authorize', input);
  });
});
