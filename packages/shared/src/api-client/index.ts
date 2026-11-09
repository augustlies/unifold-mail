// Types under ../types/openapi.d.ts are generated from docs/openapi.yaml by
// `make gen-api` (openapi-typescript) and are intentionally not committed.
import type { components } from '../types/openapi';
import {
  batchAction as postBatchAction, deleteDraft as removeDraft, listDrafts as fetchDrafts,
  saveDraft as persistDraft, sendMessage as postMessage, subscribeEvents as openEventStream,
  updateAccountFolder as patchAccountFolder,
  type BatchActionType, type Draft, type DraftList, type DraftRequest,
  type EventSubscription, type SendMessageRequest, type SendResultPayload,
  type SubscribeEventsOptions,
} from './m3-actions';
import {
  attachmentDownloadUrl as buildAttachmentDownloadUrl, getMessage as fetchMessage,
  getThread as fetchThread, listFolders as fetchFolders, listMessages as fetchMessages,
  syncAccount as triggerSync, type AttachmentDownloadOptions, type FolderList,
  type ListMessagesParams, type MessageDetail, type MessageList,
  type SyncAccountPayload, type ThreadDetail,
} from './mail';

export type {
  AttachmentDownloadOptions, AttachmentMeta, Folder, FolderList, ListMessagesParams,
  Message, MessageDetail, MessageList, MessageLocation, MessageSummary,
  SyncAccountPayload, ThreadDetail,
} from './mail';

export { attachmentDownloadPath, listMessagesPath } from './mail';
export {
  parseEventBlock, reconnectDelay, splitEventBlocks, subscribeEvents, type BatchActionPayload,
  type BatchActionType, type Draft, type DraftList, type DraftRequest, type EventFrame,
  type EventSubscription, type EventType, type FolderRole, type ParsedEvent,
  type SendMessageRequest, type SendResultPayload, type SubscribeEventsOptions,
  updateAccountFolder,
} from './m3-actions';

type S = components['schemas'];

export type Account = S['Account'];
export type AccountList = S['AccountList'];
export type AccountPayload = S['AccountPayload'];
export type ApiError = S['ApiError'];
export type ConnectionRequest = S['ConnectionRequest'];
export type CreateAccountRequest = S['CreateAccountRequest'];
export type DeletedPayload = S['DeletedPayload'];
export type DiscoveryConfig = S['DiscoveryConfig'];
export type DiscoveryPayload = S['DiscoveryPayload'];
export type HealthPayload = S['HealthPayload'];
export type LoginRequest = S['LoginRequest'];
export type PatchAccountRequest = S['PatchAccountRequest'];
export type ProbeResult = S['ProbeResult'];
export type SessionPayload = S['SessionPayload'];
export type TotpEnablePayload = S['TotpEnablePayload'];
export type TotpEnableRequest = S['TotpEnableRequest'];
export type TotpDisableRequest = S['TotpDisableRequest'];
export type TotpSetupPayload = S['TotpSetupPayload'];
export type TotpStatusPayload = S['TotpStatusPayload'];
export type TotpVerifyRequest = S['TotpVerifyRequest'];
export type AckBackupPayload = S['AckBackupPayload'];
export type LogoutPayload = S['LogoutPayload'];
export type FolderOptionsRequest = S['FolderOptionsRequest'];
// The M2 mail types are re-exported from mail.ts above.

type HttpMethod = 'GET' | 'POST' | 'PATCH' | 'DELETE';

/** Shape of every Unifold response (docs/BLUEPRINT.md §5.2). */
export interface Envelope<T> {
  data?: T | null;
  error?: ApiError | null;
  meta?: unknown;
}

/** Tokens the client keeps between calls; mirrored to the caller via onSession. */
export interface SessionState {
  accessToken?: string;
  refreshToken?: string;
  csrfToken?: string;
}

export interface UnifoldClientOptions {
  /** Origin of the API, e.g. "" for same-origin or "https://mail.example.com". */
  baseUrl?: string;
  /** Injectable fetch, mainly for tests and React Native runtimes. */
  fetch?: typeof globalThis.fetch;
  token?: string;
  refreshToken?: string;
  csrfToken?: string;
  /** Called whenever a login, TOTP verification or refresh changes the tokens. */
  onSession?: (session: SessionState) => void;
  /** Called when a request stays unauthorized after one refresh attempt. */
  onUnauthorized?: () => void;
}

/** Error thrown for every non-2xx response, carrying the backend's code. */
export class UnifoldApiError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status: number) {
    super(message);
    this.name = 'UnifoldApiError';
    this.code = code;
    this.status = status;
  }
}

const CSRF_COOKIE = 'unifold_csrf';

function readCookie(name: string): string | undefined {
  if (typeof document === 'undefined' || !document.cookie) return undefined;
  for (const part of document.cookie.split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name && rest.length > 0) return decodeURIComponent(rest.join('='));
  }
  return undefined;
}

async function readEnvelope<T>(res: Response): Promise<Envelope<T>> {
  try {
    return (await res.json()) as Envelope<T>;
  } catch {
    return {};
  }
}

/**
 * Zero-dependency, strongly typed API client for the Unifold M1 contract.
 * Web callers rely on the httpOnly session cookie plus X-CSRF-Token; mobile
 * callers set `token`/`refreshToken` and get automatic refresh on 401.
 */
export class UnifoldClient {
  private readonly baseUrl: string;
  private readonly fetcher: typeof globalThis.fetch;
  private readonly onSession?: (session: SessionState) => void;
  private readonly onUnauthorized?: () => void;
  private token?: string;
  private refreshToken?: string;
  private csrfToken?: string;
  private refreshing?: Promise<SessionPayload>;

  constructor(options: UnifoldClientOptions = {}) {
    this.baseUrl = (options.baseUrl ?? '').replace(/\/+$/, '');
    const injected = options.fetch;
    if (!injected && typeof globalThis.fetch !== 'function') {
      throw new Error('UnifoldClient: no fetch implementation available');
    }
    this.fetcher = injected ?? globalThis.fetch.bind(globalThis);
    this.token = options.token;
    this.refreshToken = options.refreshToken;
    this.csrfToken = options.csrfToken;
    this.onSession = options.onSession;
    this.onUnauthorized = options.onUnauthorized;
  }

  /** Replaces the in-memory tokens, e.g. after a page reload restored them. */
  setSession(session: SessionState): void {
    this.token = session.accessToken;
    this.refreshToken = session.refreshToken;
    this.csrfToken = session.csrfToken;
  }

  private session(): SessionState {
    return { accessToken: this.token, refreshToken: this.refreshToken, csrfToken: this.csrfToken };
  }

  private applySession(payload: SessionPayload): void {
    if (payload.access_token) this.token = payload.access_token;
    if (payload.refresh_token) this.refreshToken = payload.refresh_token;
    if (payload.csrf_token) this.csrfToken = payload.csrf_token;
    this.onSession?.(this.session());
  }

  private send(path: string, method: HttpMethod, body?: unknown): Promise<Response> {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (this.token) headers.Authorization = `Bearer ${this.token}`;
    if (!this.token && method !== 'GET') {
      const csrf = this.csrfToken ?? readCookie(CSRF_COOKIE);
      if (csrf) headers['X-CSRF-Token'] = csrf;
    }
    const init = { method, headers, credentials: 'include' as const };
    return this.fetcher(`${this.baseUrl}${path}`, {
      ...init, body: body === undefined ? undefined : JSON.stringify(body),
    });
  }

  private async request<T>(path: string, method: HttpMethod, body?: unknown, allowRefresh = true): Promise<T> {
    const res = await this.send(path, method, body);
    const envelope = await readEnvelope<T>(res);

    if (res.status === 401 && allowRefresh && this.refreshToken) {
      await this.rotateTokens();
      return this.request<T>(path, method, body, false);
    }
    if (!res.ok || envelope.error) {
      if (res.status === 401) this.onUnauthorized?.();
      throw new UnifoldApiError(
        envelope.error?.code ?? `HTTP_${res.status}`,
        envelope.error?.message ?? `request failed with status ${res.status}`,
        res.status,
      );
    }
    if (envelope.data === undefined || envelope.data === null) {
      throw new UnifoldApiError('EMPTY_RESPONSE', `empty response from ${path}`, res.status);
    }
    return envelope.data;
  }

  private rotateTokens(): Promise<SessionPayload> {
    if (!this.refreshing) {
      this.refreshing = this.doRefresh().finally(() => { this.refreshing = undefined; });
    }
    return this.refreshing;
  }

  private async doRefresh(): Promise<SessionPayload> {
    const refreshToken = this.refreshToken;
    if (!refreshToken) throw new UnifoldApiError('UNAUTHORIZED', 'no refresh token available', 401);
    const payload = await this.request<SessionPayload>(
      '/api/v1/auth/refresh', 'POST', { refresh_token: refreshToken }, false,
    );
    this.applySession(payload);
    return payload;
  }

  // ---- auth & TOTP ----

  async login(input: LoginRequest): Promise<SessionPayload> {
    const payload = await this.request<SessionPayload>('/api/v1/auth/login', 'POST', input, false);
    if (!payload.require_totp) this.applySession(payload);
    return payload;
  }

  async verifyTOTP(input: TotpVerifyRequest): Promise<SessionPayload> {
    const payload = await this.request<SessionPayload>('/api/v1/auth/totp/verify', 'POST', input, false);
    this.applySession(payload);
    return payload;
  }

  setupTOTP(): Promise<TotpSetupPayload> {
    return this.request<TotpSetupPayload>('/api/v1/auth/totp/setup', 'POST');
  }

  enableTOTP(input: TotpEnableRequest): Promise<TotpEnablePayload> {
    return this.request<TotpEnablePayload>('/api/v1/auth/totp/enable', 'POST', input);
  }

  disableTOTP(input: TotpDisableRequest): Promise<TotpStatusPayload> {
    return this.request<TotpStatusPayload>('/api/v1/auth/totp/disable', 'POST', input);
  }

  refresh(): Promise<SessionPayload> { return this.rotateTokens(); }

  async logout(): Promise<LogoutPayload> {
    try {
      return await this.request<LogoutPayload>('/api/v1/auth/logout', 'POST');
    } finally {
      this.token = undefined;
      this.refreshToken = undefined;
      this.csrfToken = undefined;
      this.onSession?.(this.session());
    }
  }

  // ---- system ----

  health(): Promise<HealthPayload> { return this.request<HealthPayload>('/api/v1/system/health', 'GET'); }

  ackMasterKeyBackup(): Promise<AckBackupPayload> {
    return this.request<AckBackupPayload>('/api/v1/system/master-key/ack-backup', 'POST');
  }

  // ---- accounts ----

  async autodiscover(emailAddress: string): Promise<DiscoveryConfig> {
    const payload = await this.request<DiscoveryPayload>('/api/v1/accounts/autodiscover', 'POST', {
      email_address: emailAddress,
    });
    return payload.config;
  }

  testConnection(input: ConnectionRequest): Promise<ProbeResult> {
    return this.request<ProbeResult>('/api/v1/accounts/test', 'POST', input);
  }

  listAccounts(): Promise<AccountList> { return this.request<AccountList>('/api/v1/accounts', 'GET'); }

  async createAccount(input: CreateAccountRequest): Promise<Account> {
    const payload = await this.request<AccountPayload>('/api/v1/accounts', 'POST', input);
    return payload.account;
  }

  async updateAccount(id: string, input: PatchAccountRequest): Promise<Account> {
    const path = `/api/v1/accounts/${encodeURIComponent(id)}`;
    const payload = await this.request<AccountPayload>(path, 'PATCH', input);
    return payload.account;
  }

  async deleteAccount(id: string): Promise<DeletedPayload> {
    return this.request<DeletedPayload>(`/api/v1/accounts/${encodeURIComponent(id)}`, 'DELETE');
  }

  // ---- mail (M2) ----
  listFolders(accountId: string): Promise<FolderList> { return fetchFolders(this, accountId); }

  syncAccount(accountId: string): Promise<SyncAccountPayload> { return triggerSync(this, accountId); }

  listMessages(params: ListMessagesParams = {}): Promise<MessageList> {
    return fetchMessages(this, params);
  }

  getMessage(id: string): Promise<MessageDetail> { return fetchMessage(this, id); }

  getThread(threadId: string): Promise<ThreadDetail> { return fetchThread(this, threadId); }

  /** Absolute URL of one attachment, for <a> and <img> tags. */
  attachmentDownloadUrl(id: string, opts: AttachmentDownloadOptions = {}): string { return buildAttachmentDownloadUrl(this.baseUrl, id, opts); }

  // ---- organise, drafts, send & events (M3) ----

  /** Applies one organise action to a set of messages (optimistic + queued). */
  batchAction(messageIds: string[], action: BatchActionType, targetFolderId?: string) {
    return postBatchAction(this, messageIds, action, targetFolderId);
  }

  listDrafts(): Promise<DraftList> { return fetchDrafts(this); }

  /** Creates a draft, or updates it when `draft.id` is set (autosave). */
  saveDraft(draft: DraftRequest): Promise<Draft> { return persistDraft(this, draft); }

  deleteDraft(id: string): Promise<{ deleted: true; id: string }> { return removeDraft(this, id); }

  sendMessage(request: SendMessageRequest): Promise<SendResultPayload> { return postMessage(this, request); }

  /** Retags one folder or switches its sync; omitted fields stay unchanged. */
  updateAccountFolder(accountId: string, folderId: string, patch: FolderOptionsRequest) { return patchAccountFolder(this, accountId, folderId, patch); }

  /** Opens the SSE stream of this user; the caller closes it on unmount. */
  subscribeEvents(
    onEvent: Parameters<typeof openEventStream>[1],
    options: Omit<SubscribeEventsOptions, 'baseUrl' | 'fetch' | 'token'> = {},
  ): EventSubscription {
    const base = { ...options, baseUrl: this.baseUrl, fetch: this.fetcher, token: this.token };
    return openEventStream(base, onEvent);
  }

  // The transport surface the helpers in mail.ts and m3-actions.ts build on.
  get<T>(path: string): Promise<T> { return this.request<T>(path, 'GET'); }
  post<T>(path: string, body?: unknown): Promise<T> { return this.request<T>(path, 'POST', body); }
  patch<T>(path: string, body?: unknown): Promise<T> { return this.request<T>(path, 'PATCH', body); }
  delete<T>(path: string): Promise<T> { return this.request<T>(path, 'DELETE'); }
}
