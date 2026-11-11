import { describe, expect, it, vi } from 'vitest';
import { LOCALE_PREFERENCES, type LocalePreference } from '../i18n';
import {
  UnifoldApiError,
  UnifoldClient,
  getPreferences,
  updatePreferences,
  type Preferences,
  type SystemTransport,
  type UpdatePreferencesRequest,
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

describe('Preferences <-> LocalePreference type alignment', () => {
  it('assigns Preferences["locale"] and LocalePreference in both directions', () => {
    for (const pref of LOCALE_PREFERENCES) {
      const asApiLocale: Preferences['locale'] = pref satisfies LocalePreference;
      const asReqLocale: UpdatePreferencesRequest['locale'] = asApiLocale;
      const backToI18n: LocalePreference = asReqLocale;
      expect(backToI18n).toBe(pref);
    }
  });
});

describe('getPreferences', () => {
  it('GETs /api/v1/preferences without a body and unwraps { locale }', async () => {
    const calls = mockFetch({ data: { locale: 'system' }, error: null });
    const client = new UnifoldClient({ baseUrl: 'https://mail.example.com/', fetch: calls, csrfToken: 'csrf-1' });

    const result = await client.getPreferences();

    expect(result).toEqual({ locale: 'system' });
    const call = lastCall(calls);
    expect(call.url).toBe('https://mail.example.com/api/v1/preferences');
    expect(call.method).toBe('GET');
    expect(call.body).toBeUndefined();
    expect(call.headers['X-CSRF-Token']).toBeUndefined();
  });

  it('works on any SystemTransport slice', async () => {
    const get = vi.fn(async () => ({ locale: 'en-US' as const }));
    const transport = { get, post: vi.fn(), patch: vi.fn(), delete: vi.fn() } as unknown as SystemTransport;

    await expect(getPreferences(transport)).resolves.toEqual({ locale: 'en-US' });
    expect(get).toHaveBeenCalledWith('/api/v1/preferences');
  });

  it('surfaces 401 UNAUTHORIZED as UnifoldApiError', async () => {
    const calls = mockFetch({ data: null, error: { code: 'UNAUTHORIZED', message: 'not signed in' } }, 401);
    const client = new UnifoldClient({ fetch: calls });

    const err = await client.getPreferences().catch((e) => e);

    expect(err).toBeInstanceOf(UnifoldApiError);
    expect((err as UnifoldApiError).status).toBe(401);
    expect((err as UnifoldApiError).code).toBe('UNAUTHORIZED');
  });
});

describe('updatePreferences', () => {
  it.each(LOCALE_PREFERENCES)('PATCHes /api/v1/preferences with { locale: %s } and CSRF header', async (locale) => {
    const calls = mockFetch({ data: { locale }, error: null });
    const client = new UnifoldClient({ baseUrl: 'https://mail.example.com', fetch: calls, csrfToken: 'csrf-pref' });

    const result = await client.updatePreferences({ locale });

    expect(result).toEqual({ locale });
    const call = lastCall(calls);
    expect(call.url).toBe('https://mail.example.com/api/v1/preferences');
    expect(call.method).toBe('PATCH');
    expect(call.body).toEqual({ locale });
    expect(call.headers['X-CSRF-Token']).toBe('csrf-pref');
    expect(call.headers['Content-Type']).toBe('application/json');
  });

  it('uses Bearer token instead of CSRF on mobile sessions and works via helper', async () => {
    const calls = mockFetch({ data: { locale: 'zh-CN' }, error: null });
    const client = new UnifoldClient({ fetch: calls, token: 'jwt-pref', csrfToken: 'csrf-ignored' });

    const result = await updatePreferences(client, { locale: 'zh-CN' });

    expect(result).toEqual({ locale: 'zh-CN' });
    const call = lastCall(calls);
    expect(call.url).toBe('/api/v1/preferences');
    expect(call.method).toBe('PATCH');
    expect(call.body).toEqual({ locale: 'zh-CN' });
    expect(call.headers.Authorization).toBe('Bearer jwt-pref');
    expect(call.headers['X-CSRF-Token']).toBeUndefined();
  });

  it('surfaces 400 ERR_INVALID_LOCALE from the server', async () => {
    const calls = mockFetch(
      { data: null, error: { code: 'ERR_INVALID_LOCALE', message: 'locale must be one of system, zh-CN, en-US' } },
      400,
    );
    const client = new UnifoldClient({ fetch: calls, csrfToken: 'csrf-pref' });

    const err = await client.updatePreferences({ locale: 'en-US' }).catch((e) => e);

    expect(err).toBeInstanceOf(UnifoldApiError);
    expect((err as UnifoldApiError).status).toBe(400);
    expect((err as UnifoldApiError).code).toBe('ERR_INVALID_LOCALE');
  });
});
