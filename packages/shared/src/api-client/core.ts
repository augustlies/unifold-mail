// Core schema aliases, envelope/session types and transport primitives shared
// by the UnifoldClient in index.ts. Split out so index.ts stays inside its
// line budget without changing any public export.
import type { components } from '../types/openapi';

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

export type HttpMethod = 'GET' | 'POST' | 'PATCH' | 'DELETE';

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
  /**
   * Called after a refresh exchanged the tokens, so mobile can persist the new
   * pair in SecureStore (web keeps the httpOnly cookie and ignores this).
   */
  onSessionUpdate?: (session: { accessToken: string; refreshToken?: string }) => void;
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

export const CSRF_COOKIE = 'unifold_csrf';

export function readCookie(name: string): string | undefined {
  if (typeof document === 'undefined' || !document.cookie) return undefined;
  for (const part of document.cookie.split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name && rest.length > 0) return decodeURIComponent(rest.join('='));
  }
  return undefined;
}

export async function readEnvelope<T>(res: Response): Promise<Envelope<T>> {
  try {
    return (await res.json()) as Envelope<T>;
  } catch {
    return {};
  }
}

/** Copies only the fields the caller set, so omitted ones keep server defaults. */
export function definedFields<T extends object>(input: T): T {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    if (value !== undefined) out[key] = value;
  }
  return out as T;
}

/**
 * Transport base of UnifoldClient: base URL, fetcher, token bookkeeping, CSRF
 * header injection and the single-flight 401 refresh. The public API methods
 * live in index.ts and build on `request`/`send` below.
 */
export class UnifoldTransport {
  protected readonly baseUrl: string;
  protected readonly fetcher: typeof globalThis.fetch;
  protected readonly onSession?: (session: SessionState) => void;
  protected readonly onUnauthorized?: () => void;
  protected readonly onSessionUpdate?: (session: { accessToken: string; refreshToken?: string }) => void;
  protected token?: string;
  protected refreshToken?: string;
  protected csrfToken?: string;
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
    this.onSessionUpdate = options.onSessionUpdate;
  }

  /** Replaces the in-memory tokens, e.g. after a page reload restored them. */
  setSession(session: SessionState): void {
    this.token = session.accessToken;
    this.refreshToken = session.refreshToken;
    this.csrfToken = session.csrfToken;
  }

  protected session(): SessionState {
    return { accessToken: this.token, refreshToken: this.refreshToken, csrfToken: this.csrfToken };
  }

  /** Refreshes through the shared single-flight path for native streaming downloads. */
  async refreshNativeDownloadToken(): Promise<string | null> {
    if (!this.refreshToken) return null;
    await this.rotateTokens();
    return this.token ?? null;
  }

  protected applySession(payload: SessionPayload): void {
    if (payload.access_token) this.token = payload.access_token;
    if (payload.refresh_token) this.refreshToken = payload.refresh_token;
    if (payload.csrf_token) this.csrfToken = payload.csrf_token;
    this.onSession?.(this.session());
  }

  protected send(path: string, method: HttpMethod, body?: unknown): Promise<Response> {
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

  protected async request<T>(path: string, method: HttpMethod, body?: unknown, allowRefresh = true): Promise<T> {
    const res = await this.send(path, method, body);
    const envelope = await readEnvelope<T>(res);

    if (res.status === 401 && allowRefresh && this.refreshToken) {
      await this.rotateTokens();
      return this.request<T>(path, method, body, false);
    }
    if (!res.ok || envelope.error) throw this.failure(res, envelope);
    if (envelope.data === undefined || envelope.data === null) {
      throw new UnifoldApiError('EMPTY_RESPONSE', `empty response from ${path}`, res.status);
    }
    return envelope.data;
  }

  /**
   * Like `request`, but for endpoints that answer with a binary body (the
   * whole-database snapshot). A non-2xx answer is still a JSON envelope, so the
   * error decoding is shared with `request` (via `failure`). Headers are
   * returned so callers can read e.g. Content-Disposition.
   */
  protected async requestBlob(
    path: string, method: HttpMethod, body?: unknown,
  ): Promise<{ blob: Blob; headers: Headers }> {
    const res = await this.send(path, method, body);
    if (!res.ok) throw this.failure(res, await readEnvelope<never>(res));
    return { blob: await res.blob(), headers: res.headers };
  }

  /** The one place a failed answer becomes an UnifoldApiError (401 also fires onUnauthorized). */
  private failure(res: Response, envelope: Envelope<unknown>): UnifoldApiError {
    if (res.status === 401) this.onUnauthorized?.();
    return new UnifoldApiError(
      envelope.error?.code ?? `HTTP_${res.status}`,
      envelope.error?.message ?? `request failed with status ${res.status}`,
      res.status,
    );
  }

  protected rotateTokens(): Promise<SessionPayload> {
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
    if (payload.access_token) {
      this.onSessionUpdate?.({ accessToken: payload.access_token, refreshToken: this.refreshToken });
    }
    return payload;
  }
}
