// M3 surface: batch organise, the draft box, multi-identity sending and the
// SSE event stream. The transport (auth, CSRF, refresh) lives in index.ts;
// this module only shapes the M3 payloads, builds their paths and parses the
// event frames, so index.ts stays inside its line budget.
import type { components } from '../types/openapi';

type S = components['schemas'];

export type BatchActionRequest = S['BatchActionRequest'];
export type BatchActionPayload = S['BatchActionPayload'];
export type BatchActionType = BatchActionRequest['action'];
export type Draft = S['Draft'];
export type DraftRequest = S['DraftRequest'];
export type DraftList = S['DraftList'];
export type SendMessageRequest = S['SendMessageRequest'];
export type SendResultPayload = S['SendResultPayload'];
export type EventFrame = S['EventFrame'];
export type EventType = EventFrame['type'];
export type Folder = S['Folder'];
export type FolderRole = Folder['role'];
export type FolderOptionsRequest = S['FolderOptionsRequest'];
export type RecategorizeRequest = S['RecategorizeRequest'];
export type RecategorizeTarget = RecategorizeRequest['target'];
export type RecategorizeResult = S['RecategorizeResult'];
export type NotJunkResult = S['NotJunkResult'];
export type SenderRule = S['SenderRule'];

/** The slice of the client the M3 helpers need. */
export interface M3Transport {
  get<T>(path: string): Promise<T>;
  post<T>(path: string, body?: unknown): Promise<T>;
  patch<T>(path: string, body?: unknown): Promise<T>;
  delete<T>(path: string): Promise<T>;
}

function encode(value: string): string {
  return encodeURIComponent(value);
}

/** One organise action applied to a set of messages. */
export function batchAction(
  client: M3Transport,
  messageIds: string[],
  action: BatchActionType,
  targetFolderId?: string,
): Promise<BatchActionPayload> {
  const body: BatchActionRequest = { message_ids: messageIds, action };
  const target = targetFolderId?.trim();
  if (target) body.target_folder_id = target;
  return client.post<BatchActionPayload>('/api/v1/messages/batch-action', body);
}

/** Every draft of the caller, most recently edited first. */
export function listDrafts(client: M3Transport): Promise<DraftList> {
  return client.get<DraftList>('/api/v1/drafts');
}

/**
 * Autosave entry point: without an id the backend creates a draft, with one it
 * updates that draft, so a composer can call it on every debounce tick.
 */
export async function saveDraft(client: M3Transport, draft: DraftRequest): Promise<Draft> {
  const payload = await client.post<{ draft: Draft }>('/api/v1/drafts', draft);
  return payload.draft;
}

/** Removes one draft of the caller. */
export function deleteDraft(client: M3Transport, id: string): Promise<{ deleted: true; id: string }> {
  return client.delete<{ deleted: true; id: string }>(`/api/v1/drafts/${encode(id)}`);
}

/** Sends one mail through the chosen identity. */
export function sendMessage(client: M3Transport, request: SendMessageRequest): Promise<SendResultPayload> {
  return client.post<SendResultPayload>('/api/v1/messages/send', request);
}

/**
 * Retags one folder of one mailbox, or switches its sync on and off. Omitted
 * fields are left untouched, so a settings screen may send only what changed.
 */
export async function updateAccountFolder(
  client: M3Transport,
  accountId: string,
  folderId: string,
  patch: FolderOptionsRequest,
): Promise<Folder> {
  const payload = await client.patch<{ folder: Folder }>(
    `/api/v1/accounts/${encode(accountId)}/folders/${encode(folderId)}`,
    patch,
  );
  return payload.folder;
}

/** Recategorizes one message and optionally remembers a sender rule. */
export function recategorizeMessage(
  client: M3Transport,
  id: string,
  request: RecategorizeRequest,
): Promise<RecategorizeResult> {
  return client.post<RecategorizeResult>(`/api/v1/messages/${encode(id)}/recategorize`, request);
}

export function markMessageNotJunk(client: M3Transport, id: string): Promise<NotJunkResult> {
  return client.post<NotJunkResult>(`/api/v1/messages/${encode(id)}/not-junk`);
}

/** Lists all sender rules for the caller. */
export async function listSenderRules(client: M3Transport): Promise<SenderRule[]> {
  const payload = await client.get<{ rules: SenderRule[] }>('/api/v1/sender-rules');
  return payload.rules;
}

/** Deletes one sender rule by id. */
export function deleteSenderRule(client: M3Transport, id: string): Promise<{ deleted: true; id: string }> {
  return client.delete<{ deleted: true; id: string }>(`/api/v1/sender-rules/${encode(id)}`);
}

/** Options of the SSE subscription. */
export interface SubscribeEventsOptions {
  /** Origin of the API, e.g. "" for same-origin. */
  baseUrl?: string;
  /** Injectable fetch, mainly for tests and React Native runtimes. */
  fetch?: typeof globalThis.fetch;
  /** Bearer token for mobile clients; web clients rely on the session cookie. */
  token?: string;
  /** First reconnect delay in ms; doubles per attempt. Default 1000. */
  initialRetryDelayMs?: number;
  /** Upper bound of the reconnect delay in ms. Default 30000. */
  maxRetryDelayMs?: number;
  /** Injectable timers, so tests do not wait for real backoff. */
  setTimeout?: (handler: () => void, ms: number) => unknown;
  clearTimeout?: (handle: unknown) => void;
  /** Called after every successful (re)connection. */
  onOpen?: () => void;
  /** Called with the delay before each reconnect attempt. */
  onReconnect?: (delayMs: number, attempt: number) => void;
  /** Called when a connection attempt fails; the stream then retries. */
  onError?: (error: unknown) => void;
}

/** Handle of one live subscription. */
export interface EventSubscription {
  /** Closes the stream and cancels any pending reconnect. */
  close: () => void;
  /** True while the stream is open or waiting to reconnect. */
  readonly active: boolean;
}

/** One parsed SSE frame: the event name plus its JSON payload. */
export interface ParsedEvent {
  type: string;
  data: EventFrame;
}

/**
 * Parses one SSE block (the text between two blank lines) into its event name
 * and JSON payload. Comment-only blocks (": ping") and blocks without a data
 * line yield null, so a keep-alive never reaches the caller.
 */
export function parseEventBlock(block: string): ParsedEvent | null {
  let type = 'message';
  const dataLines: string[] = [];
  for (const rawLine of block.split('\n')) {
    const line = rawLine.replace(/\r$/, '');
    if (!line || line.startsWith(':')) continue;
    const colon = line.indexOf(':');
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? '' : line.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    if (field === 'event') type = value;
    else if (field === 'data') dataLines.push(value);
  }
  if (dataLines.length === 0) return null;
  try {
    return { type, data: JSON.parse(dataLines.join('\n')) as EventFrame };
  } catch {
    return null;
  }
}

/** Splits a growing buffer into complete SSE blocks plus the remainder. */
export function splitEventBlocks(buffer: string): { blocks: string[]; rest: string } {
  const normalized = buffer.replace(/\r\n/g, '\n');
  const parts = normalized.split('\n\n');
  const rest = parts.pop() ?? '';
  return { blocks: parts.filter((block) => block.trim() !== ''), rest };
}

/** The delay before reconnect attempt `attempt` (1-based), capped. */
export function reconnectDelay(attempt: number, initialMs = 1000, maxMs = 30000): number {
  const base = Math.max(1, initialMs);
  const cap = Math.max(base, maxMs);
  return Math.min(cap, base * 2 ** Math.max(0, attempt - 1));
}

/**
 * Subscribes to GET /api/v1/events and calls onEvent for every parsed frame.
 * A dropped stream reconnects with exponential backoff (1s, 2s, 4s … capped),
 * and the backoff resets after a successful connection. close() is final.
 */
export function subscribeEvents(
  options: SubscribeEventsOptions,
  onEvent: (event: ParsedEvent) => void,
): EventSubscription {
  const baseUrl = (options.baseUrl ?? '').replace(/\/+$/, '');
  const fetcher = options.fetch ?? globalThis.fetch;
  if (typeof fetcher !== 'function') {
    throw new Error('subscribeEvents: no fetch implementation available');
  }
  const schedule = options.setTimeout ?? ((handler, ms) => globalThis.setTimeout(handler, ms));
  const cancel = options.clearTimeout ?? ((handle) => globalThis.clearTimeout(handle as never));
  const initial = options.initialRetryDelayMs ?? 1000;
  const max = options.maxRetryDelayMs ?? 30000;

  let closed = false;
  let attempt = 0;
  let controller: AbortController | undefined;
  let timer: unknown;

  const connect = async (): Promise<void> => {
    if (closed) return;
    controller = new AbortController();
    const headers: Record<string, string> = { Accept: 'text/event-stream' };
    if (options.token) headers.Authorization = `Bearer ${options.token}`;
    try {
      const res = await fetcher(`${baseUrl}/api/v1/events`, {
        method: 'GET',
        headers,
        credentials: 'include',
        signal: controller.signal,
      });
      if (!res.ok || !res.body) {
        throw new Error(`events stream failed with status ${res.status}`);
      }
      attempt = 0;
      options.onOpen?.();
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done || closed) break;
        buffer += decoder.decode(value, { stream: true });
        const { blocks, rest } = splitEventBlocks(buffer);
        buffer = rest;
        for (const block of blocks) {
          const parsed = parseEventBlock(block);
          if (parsed) onEvent(parsed);
        }
      }
    } catch (error) {
      if (!closed) options.onError?.(error);
    }
    if (closed) return;
    attempt += 1;
    const delay = reconnectDelay(attempt, initial, max);
    options.onReconnect?.(delay, attempt);
    timer = schedule(() => {
      void connect();
    }, delay);
  };

  void connect();

  return {
    close: () => {
      if (closed) return;
      closed = true;
      if (timer !== undefined) cancel(timer);
      controller?.abort();
    },
    get active() {
      return !closed;
    },
  };
}
