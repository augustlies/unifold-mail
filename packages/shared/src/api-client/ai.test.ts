import { describe, expect, it, vi } from 'vitest';
import {
  UnifoldApiError,
  UnifoldClient,
  copyAIProfile,
  deleteAISettings,
  getAISettings,
  listAIProviders,
  getAICatalog,
  getAICatalogModels,
  listMessagesPath,
  listVerificationCodes,
  testAISettings,
  translateMessage,
  updateAISettings,
  type AISettings,
  type AITestResult,
  type AITransport,
  type TranslateMessagePayload,
  type VerificationCodeList,
} from './index';

function jsonResponse(body: unknown, status = 200): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
}

function emptyResponse(status = 204): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => {
      throw new SyntaxError('Unexpected end of JSON input');
    },
  } as unknown as Response;
}

function mockFetch(body: unknown, status = 200) {
  return vi.fn<typeof fetch>(async () => jsonResponse(body, status));
}

function lastCall(calls: ReturnType<typeof mockFetch>) {
  const [url, init] = calls.mock.calls[calls.mock.calls.length - 1]!;
  const body = init?.body === undefined ? undefined : JSON.parse(String(init.body));
  return {
    url: String(url),
    method: init?.method,
    body,
    headers: (init?.headers ?? {}) as Record<string, string>,
  };
}

const sampleSettings: AISettings = {
  classify: {
    configured: true,
    provider: 'jev',
    preset: 'jev',
    base_url: '',
    model: '',
    key_hint: '…1234',
  },
  translate: {
    configured: false,
    provider: 'openai',
    preset: '',
    base_url: '',
    model: '',
    key_hint: '',
  },
  classify_enabled: true,
  daily_limit: 500,
  used_today: 12,
};

describe('listAIProviders & getAISettings', () => {
  it('GETs /api/v1/ai/providers without CSRF header and unwraps providers', async () => {
    const providers = [
      { name: 'jev', kind: 'decision' as const, default_base_url: 'https://api.typesafe.ai/v1', key_optional: false },
      { name: 'openai', kind: 'chat' as const, default_base_url: 'https://api.openai.com/v1', key_optional: true },
    ];
    const calls = mockFetch({ data: { providers }, error: null });
    const client = new UnifoldClient({ baseUrl: 'https://mail.example.com/', fetch: calls, csrfToken: 'csrf-ai' });

    const res = await client.listAIProviders();

    expect(res).toEqual({ providers });
    const call = lastCall(calls);
    expect(call.url).toBe('https://mail.example.com/api/v1/ai/providers');
    expect(call.method).toBe('GET');
    expect(call.body).toBeUndefined();
    expect(call.headers['X-CSRF-Token']).toBeUndefined();
  });

  it('GETs /api/v1/ai/settings and works via standalone helpers', async () => {
    const calls = mockFetch({ data: sampleSettings, error: null });
    const client = new UnifoldClient({ baseUrl: 'https://mail.example.com', fetch: calls, csrfToken: 'csrf-ai' });

    await expect(client.getAISettings()).resolves.toEqual(sampleSettings);
    const call = lastCall(calls);
    expect(call.url).toBe('https://mail.example.com/api/v1/ai/settings');
    expect(call.method).toBe('GET');
    expect(call.headers['X-CSRF-Token']).toBeUndefined();

    const get = vi.fn(async () => sampleSettings);
    const transport = { get, post: vi.fn(), put: vi.fn(), delete: vi.fn() } as unknown as AITransport;
    await expect(getAISettings(transport)).resolves.toEqual(sampleSettings);
    expect(get).toHaveBeenCalledWith('/api/v1/ai/settings');
    await listAIProviders(transport);
    expect(get).toHaveBeenCalledWith('/api/v1/ai/providers');
    await getAICatalog(transport, 'translate');
    expect(get).toHaveBeenCalledWith('/api/v1/ai/catalog?group=translate');
    await getAICatalogModels(transport, 'kimi');
    expect(get).toHaveBeenCalledWith('/api/v1/ai/catalog/kimi/models');
  });
});

describe('updateAISettings & deleteAISettings', () => {
  it('PUTs /api/v1/ai/settings with CSRF header and only the populated group', async () => {
    const calls = mockFetch({ data: sampleSettings, error: null });
    const client = new UnifoldClient({ baseUrl: 'https://mail.example.com', fetch: calls, csrfToken: 'csrf-put' });

    const res = await client.updateAISettings({
      classify: { provider: 'jev', preset: 'jev', api_key: 'jev-test-key' },
      translate: undefined,
    });

    expect(res).toEqual(sampleSettings);
    const call = lastCall(calls);
    expect(call.url).toBe('https://mail.example.com/api/v1/ai/settings');
    expect(call.method).toBe('PUT');
    expect(call.headers['X-CSRF-Token']).toBe('csrf-put');
    expect(call.body).toEqual({
      classify: { provider: 'jev', preset: 'jev', api_key: 'jev-test-key' },
    });
    expect(call.body).not.toHaveProperty('translate');

    const put = vi.fn(async () => sampleSettings);
    const transport = { get: vi.fn(), post: vi.fn(), put, delete: vi.fn() } as unknown as AITransport;
    await updateAISettings(transport, { daily_limit: 300, classify: undefined });
    expect(put).toHaveBeenCalledWith('/api/v1/ai/settings', { daily_limit: 300 });
  });

  it('DELETEs /api/v1/ai/settings with ?group=translate query and handles 204 No Content', async () => {
    const calls = vi.fn<typeof fetch>(async () => emptyResponse(204));
    const client = new UnifoldClient({ baseUrl: 'https://mail.example.com', fetch: calls, csrfToken: 'csrf-del' });

    await expect(client.deleteAISettings('translate')).resolves.toBeUndefined();
    const first = lastCall(calls);
    expect(first.url).toBe('https://mail.example.com/api/v1/ai/settings?group=translate');
    expect(first.method).toBe('DELETE');
    expect(first.headers['X-CSRF-Token']).toBe('csrf-del');

    await expect(deleteAISettings(client)).resolves.toBeUndefined();
    const second = lastCall(calls);
    expect(second.url).toBe('https://mail.example.com/api/v1/ai/settings');
    expect(second.method).toBe('DELETE');
  });
});

describe('testAISettings & translateMessage', () => {
  it('POSTs /api/v1/ai/settings/test with group in body and CSRF header', async () => {
    const testRes: AITestResult = { ok: true, latency_ms: 85, category: 'otp', confidence: 0.98 };
    const calls = mockFetch({ data: testRes, error: null });
    const client = new UnifoldClient({ baseUrl: 'https://mail.example.com', fetch: calls, csrfToken: 'csrf-test' });

    const res = await testAISettings(client, {
      group: 'classify',
      provider: 'jev',
      api_key: 'jev-key',
    });

    expect(res).toEqual(testRes);
    const call = lastCall(calls);
    expect(call.url).toBe('https://mail.example.com/api/v1/ai/settings/test');
    expect(call.method).toBe('POST');
    expect(call.headers['X-CSRF-Token']).toBe('csrf-test');
    expect(call.body).toEqual({ group: 'classify', provider: 'jev', api_key: 'jev-key' });
  });

  it('POSTs /api/v1/messages/{id}/translate and surfaces 409/429 as UnifoldApiError with code', async () => {
    const translated: TranslateMessagePayload = {
      message_id: 'msg-1',
      target_locale: 'zh-CN',
      subject: '欢迎',
      text: '你好，世界。',
    };
    const calls = mockFetch({ data: translated, error: null });
    const client = new UnifoldClient({ baseUrl: 'https://mail.example.com', fetch: calls, csrfToken: 'csrf-tr' });

    await expect(client.translateMessage('msg-1', 'zh-CN')).resolves.toEqual(translated);
    const call = lastCall(calls);
    expect(call.url).toBe('https://mail.example.com/api/v1/messages/msg-1/translate');
    expect(call.method).toBe('POST');
    expect(call.headers['X-CSRF-Token']).toBe('csrf-tr');
    expect(call.body).toEqual({ target_locale: 'zh-CN' });

    const calls409 = mockFetch(
      { data: null, error: { code: 'AI_NOT_CONFIGURED', message: '还没有配置翻译服务' } },
      409,
    );
    const client409 = new UnifoldClient({ fetch: calls409, csrfToken: 'csrf-tr' });
    const err409 = await translateMessage(client409, 'msg-1', 'en-US').catch((e: unknown) => e);
    expect(err409).toBeInstanceOf(UnifoldApiError);
    expect((err409 as UnifoldApiError).status).toBe(409);
    expect((err409 as UnifoldApiError).code).toBe('AI_NOT_CONFIGURED');

    const calls429 = mockFetch(
      { data: null, error: { code: 'AI_DAILY_LIMIT', message: '今天的 AI 调用次数用完了' } },
      429,
    );
    const client429 = new UnifoldClient({ fetch: calls429, csrfToken: 'csrf-tr' });
    const err429 = await client429.translateMessage('msg-1', 'zh-CN').catch((e: unknown) => e);
    expect(err429).toBeInstanceOf(UnifoldApiError);
    expect((err429 as UnifoldApiError).status).toBe(429);
    expect((err429 as UnifoldApiError).code).toBe('AI_DAILY_LIMIT');
  });
});

describe('listVerificationCodes & listMessages category query', () => {
  it('GETs /api/v1/verification-codes with optional within_minutes and limit', async () => {
    const list: VerificationCodeList = {
      codes: [
        {
          message_id: 'm1',
          thread_id: 't1',
          account_id: 'a1',
          from_name: 'GitHub',
          from_address: 'noreply@github.com',
          subject: 'Your verification code',
          code: '482910',
          received_at: 1700000000000,
          source: 'rule',
        },
      ],
    };
    const calls = mockFetch({ data: list, error: null });
    const client = new UnifoldClient({ baseUrl: 'https://mail.example.com', fetch: calls });

    await expect(client.listVerificationCodes({ withinMinutes: 1440, limit: 30 })).resolves.toEqual(list);
    expect(lastCall(calls).url).toBe(
      'https://mail.example.com/api/v1/verification-codes?within_minutes=1440&limit=30',
    );

    await expect(listVerificationCodes(client)).resolves.toEqual(list);
    expect(lastCall(calls).url).toBe('https://mail.example.com/api/v1/verification-codes');
  });

  it('writes category into listMessages query string', async () => {
    expect(listMessagesPath({ category: 'important' })).toBe('/api/v1/messages?category=important');
    expect(listMessagesPath({ accountId: 'acc-1', category: 'billing', limit: 20 })).toBe(
      '/api/v1/messages?account_id=acc-1&category=billing&limit=20',
    );

    const calls = mockFetch({ data: { messages: [], total: 0, next_cursor: null }, error: null });
    const client = new UnifoldClient({ baseUrl: 'https://mail.example.com', fetch: calls });
    await client.listMessages({ category: 'otp' });
    expect(lastCall(calls).url).toBe('https://mail.example.com/api/v1/messages?category=otp');
  });
});

describe('copyAIProfile', () => {
  it('POSTs /api/v1/ai/profiles/{id}/copy with CSRF and returns the target group list', async () => {
    const list = { group: 'translate' as const, active_id: '', profiles: [] };
    const calls = mockFetch({ data: list, error: null });
    const client = new UnifoldClient({ baseUrl: 'https://mail.example.com', fetch: calls, csrfToken: 'csrf-copy' });

    await expect(client.copyAIProfile('p 1', { group: 'translate', activate: true })).resolves.toEqual(list);
    const call = lastCall(calls);
    expect(call.url).toBe('https://mail.example.com/api/v1/ai/profiles/p%201/copy');
    expect(call.method).toBe('POST');
    expect(call.body).toEqual({ group: 'translate', activate: true });
    expect(call.headers['X-CSRF-Token']).toBe('csrf-copy');

    await copyAIProfile(client, 'p2', { group: 'classify' });
    expect(lastCall(calls).url).toBe('https://mail.example.com/api/v1/ai/profiles/p2/copy');
    expect(lastCall(calls).body).toEqual({ group: 'classify' });
  });
});
