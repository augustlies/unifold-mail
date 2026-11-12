import { describe, expect, it, vi } from 'vitest';
import {
  AGENT_ERROR_CODES,
  UnifoldApiError,
  UnifoldClient,
  agentErrorKind,
  approveApproval,
  getApproval,
  listApprovals,
  listAuditLogs,
  rejectApproval,
  type AgentTransport,
  type AuditLogEntry,
  type OutboundApproval,
} from './index';

function jsonResponse(body: unknown, status = 200): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
}

function mockFetch(body: unknown, status = 200) {
  return vi.fn<typeof fetch>(async () => jsonResponse(body, status));
}

function errorFetch(code: string, status: number) {
  return mockFetch({ data: null, error: { code, message: 'denied' } }, status);
}

function lastCall(calls: ReturnType<typeof mockFetch>) {
  const [url, init] = calls.mock.calls[calls.mock.calls.length - 1]!;
  const body = init?.body === undefined ? undefined : JSON.parse(String(init.body));
  return { url: String(url), method: init?.method, body, headers: init?.headers as Record<string, string> };
}

const NOW = 1_700_000_000_000;

function approval(overrides: Partial<OutboundApproval> = {}): OutboundApproval {
  return {
    id: 'apr-1', status: 'pending', from_account_id: 'acc-1',
    from_account: { id: 'acc-1', email_address: 'me@example.com', display_name: '我' },
    to: ['boss@example.com'], cc: [], bcc: [], subject: '周报', body_preview: '本周进展……',
    token_id: 'tok-1', token_name: '日程助手', token_prefix: 'gy_pat_ab12c',
    created_at: NOW, reviewed_at: 0, sent_at: 0, error_message: '',
    ...overrides,
  };
}

function auditEntry(overrides: Partial<AuditLogEntry> = {}): AuditLogEntry {
  return {
    id: 7, user_id: 'u1', actor_type: 'agent_token', actor_id: 'tok-1', actor_name: '日程助手', action: 'list_messages',
    target_type: 'message', target_id: '', ip_address: '127.0.0.1', detail_json: '{"limit":20}',
    created_at: NOW, ...overrides,
  };
}

describe('approval list', () => {
  it('omits the query string when no parameter is set and unwraps the envelope', async () => {
    const calls = mockFetch({ data: { approvals: [approval(), approval({ id: 'apr-2' })] }, error: null });
    const client = new UnifoldClient({ baseUrl: 'https://mail.example.com', fetch: calls });

    const list = await client.listApprovals();

    expect(list.approvals.map((a) => a.id)).toEqual(['apr-1', 'apr-2']);
    expect(list.approvals[0]!.from_account.email_address).toBe('me@example.com');
    const call = lastCall(calls);
    expect(call.url).toBe('https://mail.example.com/api/v1/approvals');
    expect(call.method).toBe('GET');
    expect(call.body).toBeUndefined();
  });

  it('appends status, limit and offset when given', async () => {
    const calls = mockFetch({ data: { approvals: [] }, error: null });
    const client = new UnifoldClient({ fetch: calls });

    await client.listApprovals({ status: 'failed', limit: 20, offset: 40 });

    const url = new URL(lastCall(calls).url, 'http://x');
    expect(url.pathname).toBe('/api/v1/approvals');
    expect(Object.fromEntries(url.searchParams)).toEqual({ status: 'failed', limit: '20', offset: '40' });
  });

  it('keeps offset 0 but drops parameters left undefined', async () => {
    const calls = mockFetch({ data: { approvals: [] }, error: null });
    const client = new UnifoldClient({ fetch: calls });

    await client.listApprovals({ status: undefined, offset: 0 });

    expect(lastCall(calls).url).toBe('/api/v1/approvals?offset=0');
  });

  it('works through the bare transport helper', async () => {
    const transport: AgentTransport = {
      get: vi.fn(async () => ({ approvals: [approval()] }) as never),
      post: vi.fn(), patch: vi.fn(), delete: vi.fn(),
    };

    const list = await listApprovals(transport, { status: 'pending' });

    expect(transport.get).toHaveBeenCalledWith('/api/v1/approvals?status=pending');
    expect(list.approvals).toHaveLength(1);
  });

  it('surfaces 403 ERR_AGENT_FORBIDDEN_APPROVAL for agent callers', async () => {
    const client = new UnifoldClient({ fetch: errorFetch('ERR_AGENT_FORBIDDEN_APPROVAL', 403) });

    const error = await client.listApprovals().catch((e: unknown) => e);

    expect(error).toBeInstanceOf(UnifoldApiError);
    expect(error).toMatchObject({ code: 'ERR_AGENT_FORBIDDEN_APPROVAL', status: 403 });
    expect(agentErrorKind(error)).toBe('forbiddenApproval');
  });
});

describe('approve and reject', () => {
  it('posts approve without a body and returns the sent approval', async () => {
    const sent = approval({ status: 'approved_sent', reviewed_at: NOW + 1, sent_at: NOW + 2 });
    const calls = mockFetch({ data: sent, error: null });
    const client = new UnifoldClient({ fetch: calls, csrfToken: 'csrf-1' });

    const result = await client.approveApproval('apr/1');

    expect(result.status).toBe('approved_sent');
    expect(result.sent_at).toBe(NOW + 2);
    const call = lastCall(calls);
    expect(call.url).toBe('/api/v1/approvals/apr%2F1/approve');
    expect(call.method).toBe('POST');
    expect(call.body).toBeUndefined();
    expect(call.headers['X-CSRF-Token']).toBe('csrf-1');
  });

  it('posts reject and returns the rejected approval', async () => {
    const calls = mockFetch({ data: approval({ status: 'rejected', reviewed_at: NOW + 1 }), error: null });
    const client = new UnifoldClient({ fetch: calls });

    const result = await client.rejectApproval('apr-1');

    expect(result.status).toBe('rejected');
    expect(lastCall(calls)).toMatchObject({ url: '/api/v1/approvals/apr-1/reject', method: 'POST' });
  });

  it('exposes 409 ERR_APPROVAL_ALREADY_DECIDED as alreadyDecided', async () => {
    const client = new UnifoldClient({ fetch: errorFetch('ERR_APPROVAL_ALREADY_DECIDED', 409) });

    const error = await client.rejectApproval('apr-1').catch((e: unknown) => e);

    expect(error).toMatchObject({ code: 'ERR_APPROVAL_ALREADY_DECIDED', status: 409 });
    expect(agentErrorKind(error)).toBe('alreadyDecided');
  });

  it('treats a bare 409 as alreadyDecided too', async () => {
    const calls = vi.fn<typeof fetch>(async () => jsonResponse({}, 409));
    const client = new UnifoldClient({ fetch: calls });

    const error = await client.approveApproval('apr-1').catch((e: unknown) => e);

    expect(error).toMatchObject({ code: 'HTTP_409', status: 409 });
    expect(agentErrorKind(error)).toBe('alreadyDecided');
  });

  it('exposes 502 ERR_APPROVAL_SEND_FAILED as sendFailed', async () => {
    const client = new UnifoldClient({ fetch: errorFetch('ERR_APPROVAL_SEND_FAILED', 502) });

    const error = await client.approveApproval('apr-1').catch((e: unknown) => e);

    expect(agentErrorKind(error)).toBe('sendFailed');
  });

  it('exposes 409 ERR_APPROVAL_BODY_MISMATCH as bodyMismatch, not alreadyDecided', async () => {
    const client = new UnifoldClient({ fetch: errorFetch('ERR_APPROVAL_BODY_MISMATCH', 409) });

    const error = await client.approveApproval('apr-1').catch((e: unknown) => e);

    expect(agentErrorKind(error)).toBe('bodyMismatch');
  });

  it('gets one approval with its full body', async () => {
    const detail = {
      ...approval(), body_text: '全文', body_html: '<p>全文</p>', body_html_text: '全文',
      display_body: 'html' as const, body_mismatch: false,
    };
    const calls = mockFetch({ data: detail, error: null });
    const client = new UnifoldClient({ baseUrl: 'https://mail.example.com', fetch: calls });

    expect(await client.getApproval('apr-1')).toEqual(detail);
    expect(lastCall(calls)).toMatchObject({ url: 'https://mail.example.com/api/v1/approvals/apr-1', method: 'GET' });

    const get = vi.fn(async () => detail as never);
    await getApproval({ get, post: vi.fn(), patch: vi.fn(), delete: vi.fn() }, 'a b');
    expect(get.mock.calls).toEqual([['/api/v1/approvals/a%20b']]);
  });

  it('builds the paths through the bare transport helpers', async () => {
    const post = vi.fn(async () => approval() as never);
    const transport: AgentTransport = { get: vi.fn(), post, patch: vi.fn(), delete: vi.fn() };

    await approveApproval(transport, 'a b');
    await rejectApproval(transport, 'a b');

    expect(post.mock.calls).toEqual([['/api/v1/approvals/a%20b/approve'], ['/api/v1/approvals/a%20b/reject']]);
  });
});

describe('audit logs', () => {
  it('gets the first page without query parameters', async () => {
    const calls = mockFetch({ data: { audit_logs: [auditEntry()], limit: 50, offset: 0 }, error: null });
    const client = new UnifoldClient({ fetch: calls });

    const page = await client.listAuditLogs();

    expect(page).toEqual({ audit_logs: [auditEntry()], limit: 50, offset: 0 });
    expect(page.audit_logs[0]!.detail_json).toBe('{"limit":20}');
    expect(lastCall(calls)).toMatchObject({ url: '/api/v1/audit-logs', method: 'GET' });
  });

  it('appends limit and offset', async () => {
    const transport: AgentTransport = {
      get: vi.fn(async () => ({ audit_logs: [], limit: 10, offset: 30 }) as never),
      post: vi.fn(), patch: vi.fn(), delete: vi.fn(),
    };

    const page = await listAuditLogs(transport, { limit: 10, offset: 30 });

    expect(transport.get).toHaveBeenCalledWith('/api/v1/audit-logs?limit=10&offset=30');
    expect(page.offset).toBe(30);
  });

  it('passes only limit when offset is unset', async () => {
    const calls = mockFetch({ data: { audit_logs: [], limit: 5, offset: 0 }, error: null });
    const client = new UnifoldClient({ fetch: calls });

    await client.listAuditLogs({ limit: 5 });

    expect(lastCall(calls).url).toBe('/api/v1/audit-logs?limit=5');
  });

  it('exposes 403 ERR_AGENT_FORBIDDEN_AUDIT_LOG and 400 INVALID_REQUEST', async () => {
    const forbidden = await new UnifoldClient({ fetch: errorFetch('ERR_AGENT_FORBIDDEN_AUDIT_LOG', 403) })
      .listAuditLogs().catch((e: unknown) => e);
    expect(forbidden).toMatchObject({ code: 'ERR_AGENT_FORBIDDEN_AUDIT_LOG', status: 403 });
    expect(agentErrorKind(forbidden)).toBe('forbiddenAuditLog');

    const invalid = await new UnifoldClient({ fetch: errorFetch('INVALID_REQUEST', 400) })
      .listAuditLogs({ limit: -1 }).catch((e: unknown) => e);
    expect(invalid).toMatchObject({ code: 'INVALID_REQUEST', status: 400 });
    expect(agentErrorKind(invalid)).toBeUndefined();
  });
});

describe('agentErrorKind', () => {
  it('recognises 429 ERR_DAILY_SEND_LIMIT_EXCEEDED from the send endpoint', async () => {
    const calls = mockFetch(
      { data: null, error: { code: 'ERR_DAILY_SEND_LIMIT_EXCEEDED', message: 'limit', limit: 1, used: 1 } },
      429,
    );
    const client = new UnifoldClient({ fetch: calls });

    const error = await client
      .sendMessage({ account_id: 'acc-1', to: ['a@example.com'], subject: 's', body_text: 'b' } as never)
      .catch((e: unknown) => e);

    expect(error).toMatchObject({ code: 'ERR_DAILY_SEND_LIMIT_EXCEEDED', status: 429 });
    expect(agentErrorKind(error)).toBe('dailyLimit');
  });

  it('maps every listed code and ignores non-API errors', () => {
    for (const [kind, code] of Object.entries(AGENT_ERROR_CODES)) {
      expect(agentErrorKind(new UnifoldApiError(code, 'x', 400))).toBe(kind);
    }
    expect(agentErrorKind(new UnifoldApiError('RATE_LIMITED', 'slow down', 429))).toBeUndefined();
    expect(agentErrorKind(new Error('network down'))).toBeUndefined();
    expect(agentErrorKind(undefined)).toBeUndefined();
  });
});
