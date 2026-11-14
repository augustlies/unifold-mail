import { describe, expect, it, vi } from 'vitest';
import {
  parseEventBlock,
  reconnectDelay,
  splitEventBlocks,
  subscribeEvents,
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
