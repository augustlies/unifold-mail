import { describe, expect, it, vi } from 'vitest';
import { UnifoldClient, type AuthSessionPayload } from './index';

describe('getSession', () => {
  it('sends GET /api/v1/auth/session with credentials and no CSRF header', async () => {
    const payload: AuthSessionPayload = {
      username: 'alice',
      role: 'admin',
      expires_at: 1_800_000_000_000,
    };
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ data: payload, error: null }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const client = new UnifoldClient({
      baseUrl: 'https://mail.example.com',
      fetch: fetchMock,
    });

    await expect(client.getSession()).resolves.toEqual(payload);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://mail.example.com/api/v1/auth/session');
    expect(init.method).toBe('GET');
    expect(init.credentials).toBe('include');
    const headers = new Headers(init.headers);
    expect(headers.has('X-CSRF-Token')).toBe(false);
  });
});
