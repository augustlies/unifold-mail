import { describe, expect, it, vi } from 'vitest';
import {
  UnifoldClient,
  createAgentToken,
  listAgentTokens,
  revokeAgentToken,
  updateAgentToken,
  type AgentToken,
  type AgentTransport,
  type CreateAgentTokenResult,
} from './index';

function jsonResponse(body: unknown, status = 200): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
}

function mockFetch(body: unknown, status = 200) {
  return vi.fn<typeof fetch>(async () => jsonResponse(body, status));
}

const NOW = 1_700_000_000_000;

function token(overrides: Partial<AgentToken> = {}): AgentToken {
  return {
    id: 'tok-1', user_id: 'u1', name: '日程助手', token_prefix: 'gy_pat_ab12c',
    permission_level: 'read', allowed_account_ids: ['*'], require_send_approval: true,
    daily_send_limit: 50, expires_at: 0, last_used_at: 0, revoked_at: 0, created_at: NOW,
    ...overrides,
  };
}

function lastCall(calls: ReturnType<typeof mockFetch>) {
  const [url, init] = calls.mock.calls[calls.mock.calls.length - 1]!;
  const body = init?.body === undefined ? undefined : JSON.parse(String(init.body));
  return { url, method: init?.method, body, headers: init?.headers as Record<string, string> };
}

describe('agent token list', () => {
  it('gets the token list and unwraps the envelope', async () => {
    const calls = mockFetch({ data: { tokens: [token(), token({ id: 'tok-2' })] }, error: null });
    const client = new UnifoldClient({ baseUrl: 'https://mail.example.com', fetch: calls });

    const list = await client.listAgentTokens();

    expect(list.tokens.map((t) => t.id)).toEqual(['tok-1', 'tok-2']);
    expect(list.tokens[0]).not.toHaveProperty('token_hash');
    const call = lastCall(calls);
    expect(call.url).toBe('https://mail.example.com/api/v1/agent-tokens');
    expect(call.method).toBe('GET');
    expect(call.body).toBeUndefined();
  });

  it('surfaces 403 ERR_AGENT_FORBIDDEN_TOKEN_ADMIN for agent callers', async () => {
    const calls = mockFetch(
      { data: null, error: { code: 'ERR_AGENT_FORBIDDEN_TOKEN_ADMIN', message: 'human session required' } },
      403,
    );
    const client = new UnifoldClient({ fetch: calls });

    await expect(client.listAgentTokens()).rejects.toMatchObject({
      code: 'ERR_AGENT_FORBIDDEN_TOKEN_ADMIN', status: 403,
    });
  });
});

describe('agent token creation', () => {
  it('posts every field set and reads the one-time plaintext token', async () => {
    const created: CreateAgentTokenResult = {
      ...token({ permission_level: 'send', allowed_account_ids: ['acc-1'], require_send_approval: false, daily_send_limit: 10 }),
      token: 'gy_pat_ab12cdefghijklmnopqrstuvwxyz',
    };
    const calls = mockFetch({ data: created, error: null }, 201);
    const client = new UnifoldClient({ fetch: calls, csrfToken: 'csrf-1' });

    const result = await client.createAgentToken({
      name: '发信助手', permission_level: 'send', allowed_account_ids: ['acc-1'],
      require_send_approval: false, daily_send_limit: 10, expires_at: NOW + 86_400_000,
    });

    expect(result.token).toBe('gy_pat_ab12cdefghijklmnopqrstuvwxyz');
    expect(result.token_prefix).toBe('gy_pat_ab12c');
    expect(result.require_send_approval).toBe(false);
    const call = lastCall(calls);
    expect(call.url).toBe('/api/v1/agent-tokens');
    expect(call.method).toBe('POST');
    expect(call.headers['X-CSRF-Token']).toBe('csrf-1');
    expect(call.body).toEqual({
      name: '发信助手', permission_level: 'send', allowed_account_ids: ['acc-1'],
      require_send_approval: false, daily_send_limit: 10, expires_at: NOW + 86_400_000,
    });
  });

  it('omits optional fields left undefined so backend defaults apply', async () => {
    const calls = mockFetch({ data: { ...token(), token: 'gy_pat_x' }, error: null }, 201);
    const client = new UnifoldClient({ fetch: calls });

    await client.createAgentToken({
      name: '只读助手', permission_level: 'read', require_send_approval: undefined, expires_at: undefined,
    });

    const body = lastCall(calls).body as Record<string, unknown>;
    expect(body).toEqual({ name: '只读助手', permission_level: 'read' });
    expect(Object.keys(body)).not.toContain('require_send_approval');
    expect(Object.keys(body)).not.toContain('allowed_account_ids');
  });

  it('keeps explicit falsy values such as false and 0', async () => {
    const calls = mockFetch({ data: { ...token(), token: 'gy_pat_x' }, error: null }, 201);
    const client = new UnifoldClient({ fetch: calls });

    await client.createAgentToken({
      name: 'n', permission_level: 'organize', require_send_approval: false, daily_send_limit: 0, expires_at: 0,
    });

    expect(lastCall(calls).body).toEqual({
      name: 'n', permission_level: 'organize', require_send_approval: false, daily_send_limit: 0, expires_at: 0,
    });
  });

  it('surfaces 400 INVALID_REQUEST from validation', async () => {
    const calls = mockFetch({ data: null, error: { code: 'INVALID_REQUEST', message: 'name is required' } }, 400);
    const client = new UnifoldClient({ fetch: calls });

    await expect(client.createAgentToken({ name: ' ', permission_level: 'read' })).rejects.toMatchObject({
      code: 'INVALID_REQUEST', status: 400,
    });
  });
});

describe('agent token update', () => {
  it('patches only the provided fields on the encoded id path', async () => {
    const calls = mockFetch({ data: token({ id: 'tok/1', permission_level: 'organize' }), error: null });
    const client = new UnifoldClient({ baseUrl: 'https://mail.example.com', fetch: calls });

    const updated = await client.updateAgentToken('tok/1', { permission_level: 'organize', name: undefined });

    expect(updated.permission_level).toBe('organize');
    const call = lastCall(calls);
    expect(call.url).toBe('https://mail.example.com/api/v1/agent-tokens/tok%2F1');
    expect(call.method).toBe('PATCH');
    expect(call.body).toEqual({ permission_level: 'organize' });
  });

  it('sends the mailbox scope and approval switch as given', async () => {
    const calls = mockFetch({ data: token(), error: null });
    const client = new UnifoldClient({ fetch: calls });

    await client.updateAgentToken('tok-1', { allowed_account_ids: ['*'], require_send_approval: true, daily_send_limit: 5 });

    expect(lastCall(calls).body).toEqual({ allowed_account_ids: ['*'], require_send_approval: true, daily_send_limit: 5 });
  });

  it('surfaces 404 NOT_FOUND for a token of another user', async () => {
    const calls = mockFetch({ data: null, error: { code: 'NOT_FOUND', message: 'agent token not found' } }, 404);
    const client = new UnifoldClient({ fetch: calls });

    await expect(client.updateAgentToken('tok-x', { name: 'n' })).rejects.toMatchObject({ code: 'NOT_FOUND', status: 404 });
  });
});

describe('agent token revocation', () => {
  it('deletes the token without a body and returns its revoked state', async () => {
    const calls = mockFetch({ data: token({ revoked_at: NOW + 1 }), error: null });
    const client = new UnifoldClient({ fetch: calls, csrfToken: 'csrf-1' });

    const revoked = await client.revokeAgentToken('tok-1');

    expect(revoked.revoked_at).toBe(NOW + 1);
    const call = lastCall(calls);
    expect(call.url).toBe('/api/v1/agent-tokens/tok-1');
    expect(call.method).toBe('DELETE');
    expect(call.body).toBeUndefined();
    expect(call.headers['X-CSRF-Token']).toBe('csrf-1');
  });
});

describe('agent helpers on a bare transport', () => {
  it('route through get/post/patch/delete only', async () => {
    const transport: AgentTransport = {
      get: vi.fn(async () => ({ tokens: [] }) as never),
      post: vi.fn(async () => ({ ...token(), token: 'gy_pat_x' }) as never),
      patch: vi.fn(async () => token() as never),
      delete: vi.fn(async () => token({ revoked_at: NOW }) as never),
    };

    await listAgentTokens(transport);
    await createAgentToken(transport, { name: 'n', permission_level: 'read' });
    await updateAgentToken(transport, 'a b', { name: 'm' });
    await revokeAgentToken(transport, 'a b');

    expect(transport.get).toHaveBeenCalledWith('/api/v1/agent-tokens');
    expect(transport.post).toHaveBeenCalledWith('/api/v1/agent-tokens', { name: 'n', permission_level: 'read' });
    expect(transport.patch).toHaveBeenCalledWith('/api/v1/agent-tokens/a%20b', { name: 'm' });
    expect(transport.delete).toHaveBeenCalledWith('/api/v1/agent-tokens/a%20b');
  });
});
