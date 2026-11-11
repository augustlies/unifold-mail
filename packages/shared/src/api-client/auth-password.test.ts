import { describe, expect, it, vi } from 'vitest';
import {
  UnifoldApiError,
  UnifoldClient,
  type ChangePasswordPayload,
  type ChangePasswordRequest,
  type RevokeSessionsPayload,
} from './index';

function jsonResponse(body: unknown, status = 200): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
}

function mockFetch(body: unknown, status = 200) {
  return vi.fn<typeof fetch>(async () => jsonResponse(body, status));
}

function lastCall(calls: ReturnType<typeof mockFetch>) {
  const [url, init] = calls.mock.calls[calls.mock.calls.length - 1]!;
  const body = init?.body === undefined ? undefined : JSON.parse(String(init.body));
  return { url: String(url), method: init?.method, body, headers: init?.headers as Record<string, string> };
}

describe('changePassword', () => {
  it('POSTs both passwords to /api/v1/auth/password with the CSRF header', async () => {
    const payload: ChangePasswordPayload = { password_changed: true, sessions_revoked: 2 };
    const calls = mockFetch({ data: payload, error: null });
    const client = new UnifoldClient({ baseUrl: 'https://mail.example.com/', fetch: calls, csrfToken: 'csrf-1' });
    const body: ChangePasswordRequest = { current_password: 'old-password-1', new_password: 'new-password-12' };

    await expect(client.changePassword(body)).resolves.toEqual(payload);

    const call = lastCall(calls);
    expect(call.url).toBe('https://mail.example.com/api/v1/auth/password');
    expect(call.method).toBe('POST');
    expect(call.body).toEqual(body);
    expect(call.headers['X-CSRF-Token']).toBe('csrf-1');
    expect(call.headers['Content-Type']).toBe('application/json');
  });

  it('rejects with the backend code on a wrong current password (403)', async () => {
    const calls = mockFetch({ data: null, error: { code: 'INVALID_CREDENTIALS', message: 'bad' } }, 403);
    const onUnauthorized = vi.fn();
    const client = new UnifoldClient({ fetch: calls, csrfToken: 'csrf-1', onUnauthorized });

    const err = await client
      .changePassword({ current_password: 'wrong', new_password: 'new-password-12' })
      .catch((e: unknown) => e);

    expect(err).toBeInstanceOf(UnifoldApiError);
    expect((err as UnifoldApiError).status).toBe(403);
    expect((err as UnifoldApiError).code).toBe('INVALID_CREDENTIALS');
    expect(onUnauthorized).not.toHaveBeenCalled();
  });

  it('surfaces PASSWORD_TOO_WEAK (400)', async () => {
    const calls = mockFetch({ data: null, error: { code: 'PASSWORD_TOO_WEAK', message: 'weak' } }, 400);
    const client = new UnifoldClient({ fetch: calls, csrfToken: 'csrf-1' });

    const err = await client
      .changePassword({ current_password: 'old-password-1', new_password: 'short' })
      .catch((e: unknown) => e);

    expect((err as UnifoldApiError).code).toBe('PASSWORD_TOO_WEAK');
  });
});

describe('revokeAllSessions', () => {
  it('POSTs /api/v1/auth/sessions/revoke-all without a body and with the CSRF header', async () => {
    const payload: RevokeSessionsPayload = { sessions_revoked: 3 };
    const calls = mockFetch({ data: payload, error: null });
    const client = new UnifoldClient({ baseUrl: 'https://mail.example.com', fetch: calls, csrfToken: 'csrf-2' });

    await expect(client.revokeAllSessions()).resolves.toEqual(payload);

    const call = lastCall(calls);
    expect(call.url).toBe('https://mail.example.com/api/v1/auth/sessions/revoke-all');
    expect(call.method).toBe('POST');
    expect(call.body).toBeUndefined();
    expect(call.headers['X-CSRF-Token']).toBe('csrf-2');
  });
});
