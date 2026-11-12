import { describe, expect, it, vi } from 'vitest';
import {
  UnifoldApiError,
  UnifoldClient,
  type ChangeUsernamePayload,
  type ChangeUsernameRequest,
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

describe('changeUsername', () => {
  it('POSTs current_password and new_username to /api/v1/auth/username with the CSRF header', async () => {
    const payload: ChangeUsernamePayload = { username: 'alice' };
    const calls = mockFetch({ data: payload, error: null });
    const client = new UnifoldClient({ baseUrl: 'https://mail.example.com/', fetch: calls, csrfToken: 'csrf-1' });
    const body: ChangeUsernameRequest = { current_password: 'old-password-1', new_username: 'alice' };

    await expect(client.changeUsername(body)).resolves.toEqual(payload);

    const call = lastCall(calls);
    expect(call.url).toBe('https://mail.example.com/api/v1/auth/username');
    expect(call.method).toBe('POST');
    expect(call.body).toEqual(body);
    expect(call.headers['X-CSRF-Token']).toBe('csrf-1');
    expect(call.headers['Content-Type']).toBe('application/json');
  });

  it('rejects with UnifoldApiError and USERNAME_TAKEN on 409', async () => {
    const calls = mockFetch({ data: null, error: { code: 'USERNAME_TAKEN', message: 'taken' } }, 409);
    const client = new UnifoldClient({ fetch: calls, csrfToken: 'csrf-1' });

    const err = await client
      .changeUsername({ current_password: 'old-password-1', new_username: 'bob' })
      .catch((e: unknown) => e);

    expect(err).toBeInstanceOf(UnifoldApiError);
    expect((err as UnifoldApiError).status).toBe(409);
    expect((err as UnifoldApiError).code).toBe('USERNAME_TAKEN');
  });
});
