import { describe, expect, it, vi } from 'vitest';
import {
  UnifoldClient,
  parseEventBlock,
  reconnectDelay,
  splitEventBlocks,
  subscribeEvents,
  type Draft,
  type EventFrame,
  type ParsedEvent,
} from './index';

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

const NOW = 1_700_000_000_000;

function draft(overrides: Partial<Draft> = {}): Draft {
  return {
    id: 'draft-1', user_id: 'u1', account_id: 'acc-1', in_reply_to_message_id: '',
    to: ['office@school.edu.cn'], cc: [], bcc: [], subject: '学费发票',
    body_text: '您好', body_html: '<p>您好</p>', created_at: NOW, updated_at: NOW,
    ...overrides,
  };
}

/** A fetch whose body streams the given chunks, then ends. */
function streamFetch(chunks: string[], status = 200) {
  return vi.fn<typeof fetch>(async () => {
    const encoder = new TextEncoder();
    let index = 0;
    const body = {
      getReader: () => ({
        read: async () => {
          if (index >= chunks.length) return { value: undefined, done: true };
          const value = encoder.encode(chunks[index]);
          index += 1;
          return { value, done: false };
        },
      }),
    };
    return { ok: status >= 200 && status < 300, status, body } as unknown as Response;
  });
}

describe('M3 batch action', () => {
  it('posts the action with its message ids and target folder', async () => {
    const calls = mockFetch({
      body: { data: { applied: true, action: 'move', count: 2 }, error: null },
    });
    const client = new UnifoldClient({ baseUrl: 'https://mail.example.com', fetch: calls, csrfToken: 'csrf-1' });

    const result = await client.batchAction(['m-1', 'm-2'], 'move', 'folder-archive');

    expect(result).toEqual({ applied: true, action: 'move', count: 2 });
    const [url, init] = calls.mock.calls[0]!;
    expect(url).toBe('https://mail.example.com/api/v1/messages/batch-action');
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toEqual({
      message_ids: ['m-1', 'm-2'], action: 'move', target_folder_id: 'folder-archive',
    });
    expect((init?.headers as Record<string, string>)['X-CSRF-Token']).toBe('csrf-1');
  });

  it('omits the target folder for a flag-only action', async () => {
    const calls = mockFetch({ body: { data: { applied: true, action: 'mark_read', count: 1 }, error: null } });
    const client = new UnifoldClient({ fetch: calls });

    await client.batchAction(['m-1'], 'mark_read');

    expect(JSON.parse(String(calls.mock.calls[0]![1]?.body))).toEqual({
      message_ids: ['m-1'], action: 'mark_read',
    });
  });

  it('surfaces the backend error code of a rejected action', async () => {
    const calls = mockFetch({
      body: { data: null, error: { code: 'INVALID_REQUEST', message: 'target_folder_id is required for move' } },
      status: 400,
    });
    const client = new UnifoldClient({ fetch: calls });

    await expect(client.batchAction(['m-1'], 'move')).rejects.toMatchObject({
      code: 'INVALID_REQUEST', status: 400,
    });
  });
});

describe('M3 drafts', () => {
  it('lists the drafts of the caller', async () => {
    const calls = mockFetch({ body: { data: { drafts: [draft()], total: 1 }, error: null } });
    const client = new UnifoldClient({ fetch: calls });

    const list = await client.listDrafts();

    expect(list.total).toBe(1);
    expect(list.drafts[0]?.subject).toBe('学费发票');
    expect(calls.mock.calls[0]![0]).toBe('/api/v1/drafts');
    expect(calls.mock.calls[0]![1]?.method).toBe('GET');
  });

  it('creates a draft and unwraps the stored row', async () => {
    const calls = mockFetch({ body: { data: { draft: draft() }, error: null }, status: 201 });
    const client = new UnifoldClient({ fetch: calls, csrfToken: 'csrf-1' });

    const saved = await client.saveDraft({ account_id: 'acc-1', subject: '学费发票', to: ['office@school.edu.cn'] });

    expect(saved.id).toBe('draft-1');
    expect(calls.mock.calls[0]![1]?.method).toBe('POST');
    expect(JSON.parse(String(calls.mock.calls[0]![1]?.body))).toEqual({
      account_id: 'acc-1', subject: '学费发票', to: ['office@school.edu.cn'],
    });
  });

  it('updates an existing draft by sending its id (autosave)', async () => {
    const calls = mockFetch({ body: { data: { draft: draft({ body_text: '改过的正文' }) }, error: null } });
    const client = new UnifoldClient({ fetch: calls });

    const saved = await client.saveDraft({ id: 'draft-1', account_id: 'acc-1', body_text: '改过的正文' });

    expect(saved.body_text).toBe('改过的正文');
    expect(JSON.parse(String(calls.mock.calls[0]![1]?.body))).toMatchObject({ id: 'draft-1' });
  });

  it('deletes a draft and encodes its id', async () => {
    const calls = mockFetch({ body: { data: { deleted: true, id: 'a/b' }, error: null } });
    const client = new UnifoldClient({ fetch: calls, csrfToken: 'csrf-1' });

    const result = await client.deleteDraft('a/b');

    expect(result).toEqual({ deleted: true, id: 'a/b' });
    expect(calls.mock.calls[0]![0]).toBe('/api/v1/drafts/a%2Fb');
    expect(calls.mock.calls[0]![1]?.method).toBe('DELETE');
  });
});

describe('M3 send', () => {
  it('posts the send request and returns the sent copy decision', async () => {
    const calls = mockFetch({
      body: {
        data: {
          sent: true, message_id: '<abc@unifold>', answered_message_id: 'm-1', skipped_append: true,
        },
        error: null,
      },
    });
    const client = new UnifoldClient({ fetch: calls, csrfToken: 'csrf-1' });

    const result = await client.sendMessage({
      account_id: 'acc-1', draft_id: 'draft-1', in_reply_to_message_id: 'm-1',
      to: ['office@school.edu.cn'], subject: 'Re: 学费发票', body_text: '收到',
    });

    expect(result.skipped_append).toBe(true);
    expect(result.answered_message_id).toBe('m-1');
    expect(calls.mock.calls[0]![0]).toBe('/api/v1/messages/send');
    expect(JSON.parse(String(calls.mock.calls[0]![1]?.body))).toMatchObject({
      account_id: 'acc-1', draft_id: 'draft-1', in_reply_to_message_id: 'm-1',
    });
  });

  it('reports a receive-only mailbox with its own error code', async () => {
    const calls = mockFetch({
      body: { data: null, error: { code: 'ERR_ACCOUNT_RECEIVE_ONLY', message: 'this mailbox is receive only' } },
      status: 400,
    });
    const client = new UnifoldClient({ fetch: calls });

    await expect(client.sendMessage({ account_id: 'acc-1', to: ['a@b.cn'] })).rejects.toMatchObject({
      code: 'ERR_ACCOUNT_RECEIVE_ONLY', status: 400,
    });
  });
});

describe('M3 folder options', () => {
  const folder = {
    id: 'f-1', user_id: 'u1', account_id: 'acc-1', remote_name: '[Gmail]/All Mail',
    display_name: 'All Mail', role: 'all', sync_enabled: true, uid_validity: 1,
    uid_next: 2, highest_modseq: 3, unread_count: 0, total_count: 9,
    created_at: NOW, updated_at: NOW,
  };

  it('patches the role and the sync switch of one folder', async () => {
    const calls = mockFetch({ body: { data: { folder }, error: null } });
    const client = new UnifoldClient({ fetch: calls, csrfToken: 'csrf-1' });
    const updated = await client.updateAccountFolder('acc/1', 'f 1', { role: 'archive', sync_enabled: true });
    expect(updated.role).toBe('all');
    expect(calls.mock.calls[0]![0]).toBe('/api/v1/accounts/acc%2F1/folders/f%201');
    expect(calls.mock.calls[0]![1]?.method).toBe('PATCH');
    expect(JSON.parse(String(calls.mock.calls[0]![1]?.body))).toEqual({ role: 'archive', sync_enabled: true });
  });

  it('sends only the field that changed', async () => {
    const calls = mockFetch({ body: { data: { folder }, error: null } });
    const client = new UnifoldClient({ fetch: calls, csrfToken: 'csrf-1' });
    await client.updateAccountFolder('acc-1', 'f-1', { sync_enabled: false });
    expect(JSON.parse(String(calls.mock.calls[0]![1]?.body))).toEqual({ sync_enabled: false });
  });

  it('surfaces the backend error of an unknown folder', async () => {
    const calls = mockFetch({ body: { data: null, error: { code: 'NOT_FOUND', message: 'not found' } }, status: 404 });
    const client = new UnifoldClient({ fetch: calls, csrfToken: 'csrf-1' });
    await expect(client.updateAccountFolder('acc-1', 'missing', { role: 'trash' }))
      .rejects.toMatchObject({ code: 'NOT_FOUND', status: 404 });
  });
});

describe('sender rules & recategorize', () => {
  it('posts recategorize with encoded id and CSRF header', async () => {
    const result = { message_id: 'm/1', target: 'billing', moved: false };
    const calls = mockFetch({ body: { data: result, error: null } });
    const client = new UnifoldClient({ fetch: calls, csrfToken: 'csrf-1' });
    const got = await client.recategorizeMessage('m/1', { target: 'billing', remember: true });
    expect(got).toEqual(result);
    expect(calls.mock.calls[0]![0]).toBe('/api/v1/messages/m%2F1/recategorize');
    expect(calls.mock.calls[0]![1]?.method).toBe('POST');
    expect(JSON.parse(String(calls.mock.calls[0]![1]?.body))).toEqual({ target: 'billing', remember: true });
    expect((calls.mock.calls[0]![1]?.headers as Record<string, string>)['X-CSRF-Token']).toBe('csrf-1');
  });

  it('lists sender rules', async () => {
    const rules = [{ id: 'r-1', from_address: 'a@b.com', target: 'promo', created_at: 1, updated_at: 2 }];
    const calls = mockFetch({ body: { data: { rules }, error: null } });
    const client = new UnifoldClient({ fetch: calls });
    expect(await client.listSenderRules()).toEqual(rules);
    expect(calls.mock.calls[0]![0]).toBe('/api/v1/sender-rules');
    expect(calls.mock.calls[0]![1]?.method).toBe('GET');
  });

  it('deletes a sender rule with encoded id and CSRF header', async () => {
    const calls = mockFetch({ body: { data: { deleted: true, id: 'r/1' }, error: null } });
    const client = new UnifoldClient({ fetch: calls, csrfToken: 'csrf-1' });
    expect(await client.deleteSenderRule('r/1')).toEqual({ deleted: true, id: 'r/1' });
    expect(calls.mock.calls[0]![0]).toBe('/api/v1/sender-rules/r%2F1');
    expect(calls.mock.calls[0]![1]?.method).toBe('DELETE');
    expect((calls.mock.calls[0]![1]?.headers as Record<string, string>)['X-CSRF-Token']).toBe('csrf-1');
  });
});

describe('SSE frame parsing', () => {
  it('parses an event name and its JSON payload', () => {
    const frame: EventFrame = {
      type: 'message.updated', user_id: 'u1', at: '2024-01-01T00:00:00Z',
      data: { message_ids: ['m-1'], action: 'mark_read' },
    };
    const parsed = parseEventBlock(`event: message.updated\ndata: ${JSON.stringify(frame)}`);

    expect(parsed?.type).toBe('message.updated');
    expect(parsed?.data.data).toEqual({ message_ids: ['m-1'], action: 'mark_read' });
  });

  it('ignores keep-alive comments and blocks without data', () => {
    expect(parseEventBlock(': ping')).toBeNull();
    expect(parseEventBlock('event: message.new')).toBeNull();
    expect(parseEventBlock('data: not-json')).toBeNull();
  });

  it('joins multi-line data and tolerates CRLF', () => {
    const parsed = parseEventBlock('event: resync_required\r\ndata: {"type":"resync_required",\r\ndata: "at":"2024-01-01T00:00:00Z"}');

    expect(parsed?.type).toBe('resync_required');
    expect(parsed?.data.at).toBe('2024-01-01T00:00:00Z');
  });

  it('splits a buffer into complete blocks and keeps the remainder', () => {
    const { blocks, rest } = splitEventBlocks('event: a\ndata: {}\n\nevent: b\ndata: {"x"');

    expect(blocks).toEqual(['event: a\ndata: {}']);
    expect(rest).toBe('event: b\ndata: {"x"');
  });

  it('backs off exponentially and caps the delay', () => {
    expect(reconnectDelay(1)).toBe(1000);
    expect(reconnectDelay(2)).toBe(2000);
    expect(reconnectDelay(3)).toBe(4000);
    expect(reconnectDelay(10)).toBe(30000);
    expect(reconnectDelay(1, 500, 1500)).toBe(500);
    expect(reconnectDelay(4, 500, 1500)).toBe(1500);
  });
});

describe('subscribeEvents', () => {
  it('streams parsed frames and sends the bearer token', async () => {
    const frame: EventFrame = { type: 'message.new', message_id: 'm-9', at: '2024-01-01T00:00:00Z' };
    const calls = streamFetch([`: ping\n\n`, `event: message.new\ndata: ${JSON.stringify(frame)}\n\n`]);
    const events: ParsedEvent[] = [];

    const sub = subscribeEvents({ baseUrl: 'https://mail.example.com/', fetch: calls, token: 'jwt-1' },
      (event) => events.push(event));
    await vi.waitFor(() => expect(events).toHaveLength(1));
    sub.close();

    expect(events[0]?.type).toBe('message.new');
    expect(events[0]?.data.message_id).toBe('m-9');
    const [url, init] = calls.mock.calls[0]!;
    expect(url).toBe('https://mail.example.com/api/v1/events');
    expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer jwt-1');
    expect((init?.headers as Record<string, string>).Accept).toBe('text/event-stream');
    expect(sub.active).toBe(false);
  });

  it('reconnects with exponential backoff after the stream ends', async () => {
    // A stream that never opens, so the attempt counter keeps growing.
    const calls = vi.fn<typeof fetch>(async () => jsonResponse({}, 503));
    const delays: number[] = [];
    const timers: Array<() => void> = [];

    const sub = subscribeEvents({
      fetch: calls,
      setTimeout: (handler) => {
        timers.push(handler);
        return timers.length;
      },
      clearTimeout: () => {},
      onReconnect: (delay) => delays.push(delay),
    }, () => {});
    await vi.waitFor(() => expect(delays).toEqual([1000]));
    timers.shift()?.();
    await vi.waitFor(() => expect(delays).toEqual([1000, 2000]));
    timers.shift()?.();
    await vi.waitFor(() => expect(delays).toEqual([1000, 2000, 4000]));
    sub.close();
    expect(calls).toHaveBeenCalledTimes(3);
  });

  it('reports a failed connection and retries instead of throwing', async () => {
    const calls = vi.fn<typeof fetch>(async () => jsonResponse({}, 401));
    const errors: unknown[] = [];
    const timers: Array<() => void> = [];

    const sub = subscribeEvents({
      fetch: calls,
      setTimeout: (handler) => {
        timers.push(handler);
        return timers.length;
      },
      clearTimeout: () => {},
      onError: (error) => errors.push(error),
    }, () => {});
    await vi.waitFor(() => expect(errors).toHaveLength(1));
    expect(timers).toHaveLength(1);
    sub.close();
    expect(sub.active).toBe(false);
  });

  it('stops reconnecting once closed', async () => {
    const calls = streamFetch([]);
    const timers: Array<() => void> = [];
    const sub = subscribeEvents({
      fetch: calls,
      setTimeout: (handler) => {
        timers.push(handler);
        return timers.length;
      },
      clearTimeout: () => {},
    }, () => {});
    await vi.waitFor(() => expect(timers).toHaveLength(1));
    sub.close();
    timers.shift()?.();
    await Promise.resolve();
    expect(calls).toHaveBeenCalledTimes(1);
  });
});
