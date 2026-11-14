// M6-H08e surface: compose attachment uploads (with XMLHttpRequest progress),
// upload deletion, and recipient autocomplete suggestions.
import type { components } from '../types/openapi';
import { CSRF_COOKIE, type Envelope, readCookie, UnifoldApiError, type UnifoldTransport } from './core';

type S = components['schemas'];

/** Metadata returned by `POST /api/v1/compose/uploads`. */
export type ComposeUpload = S['ComposeUpload'];
/** One recipient autocomplete suggestion (`{ name, address }`). */
export type ContactSuggestion = S['ContactSuggestion'];
/** Envelope `data` shape of `GET /api/v1/contacts/suggest`. */
export type ContactsSuggestData = S['ContactsSuggestData'];

/** Progress callback invoked with `(loaded, total)` bytes during XHR upload. */
export type UploadProgressCallback = (loaded: number, total: number) => void;

/** Minimal client surface needed by `deleteComposeUpload` and `suggestContacts`. */
export interface ComposeTransport {
  get<T>(path: string): Promise<T>;
  delete(path: string): Promise<void>;
}

/** Optional connection/auth fields read from `UnifoldClient` during XHR upload. */
export interface ComposeUploadOptions {
  readonly baseUrl?: string;
  readonly token?: string;
  readonly csrfToken?: string;
  readonly onUnauthorized?: () => void;
}
export type ComposeUploadClient = UnifoldTransport | ComposeUploadOptions;

const COMPOSE_UPLOADS_PATH = '/api/v1/compose/uploads';
const CONTACTS_SUGGEST_PATH = '/api/v1/contacts/suggest';

function parseEnvelope<T>(raw: string): Envelope<T> {
  if (!raw) return {};
  try {
    return JSON.parse(raw) as Envelope<T>;
  } catch {
    return {};
  }
}

/**
 * Uploads one compose attachment via `POST /api/v1/compose/uploads` using
 * `XMLHttpRequest` so callers receive byte-level upload progress. Sends
 * credentials (`withCredentials = true`), `Authorization` when a bearer token
 * is set, or `X-CSRF-Token` from the client / `unifold_csrf` cookie. Non-2xx
 * responses and envelope errors are rejected as `UnifoldApiError`.
 */
export function uploadComposeAttachment(
  client: ComposeUploadClient,
  file: File,
  onProgress?: UploadProgressCallback,
  signal?: AbortSignal,
): Promise<ComposeUpload> {
  return new Promise<ComposeUpload>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new UnifoldApiError('ABORTED', 'upload aborted', 0));
      return;
    }

    const opts = client as ComposeUploadOptions;
    const xhr = new XMLHttpRequest();
    const baseUrl = (opts.baseUrl ?? '').replace(/\/+$/, '');
    xhr.open('POST', `${baseUrl}${COMPOSE_UPLOADS_PATH}`, true);
    xhr.withCredentials = true;
    xhr.setRequestHeader('Accept', 'application/json');

    if (opts.token) {
      xhr.setRequestHeader('Authorization', `Bearer ${opts.token}`);
    } else {
      const csrf = opts.csrfToken ?? readCookie(CSRF_COOKIE);
      if (csrf) xhr.setRequestHeader('X-CSRF-Token', csrf);
    }

    if (onProgress && xhr.upload) {
      xhr.upload.onprogress = (ev: ProgressEvent) => {
        onProgress(ev.loaded, ev.lengthComputable && ev.total > 0 ? ev.total : file.size);
      };
    }

    const onAbortSignal = () => xhr.abort();
    signal?.addEventListener('abort', onAbortSignal, { once: true });
    const cleanup = () => signal?.removeEventListener('abort', onAbortSignal);

    xhr.onload = () => {
      cleanup();
      const status = xhr.status;
      const envelope = parseEnvelope<ComposeUpload>(xhr.responseText);
      if (status < 200 || status >= 300 || envelope.error) {
        if (status === 401) opts.onUnauthorized?.();
        const code = envelope.error?.code ?? `HTTP_${status}`;
        const msg = envelope.error?.message ?? `request failed with status ${status}`;
        reject(new UnifoldApiError(code, msg, status));
        return;
      }
      if (!envelope.data) {
        reject(new UnifoldApiError('EMPTY_RESPONSE', `empty response from ${COMPOSE_UPLOADS_PATH}`, status));
        return;
      }
      resolve(envelope.data);
    };

    xhr.onerror = () => {
      cleanup();
      reject(new UnifoldApiError('NETWORK_ERROR', 'upload network error', 0));
    };

    xhr.onabort = () => {
      cleanup();
      reject(new UnifoldApiError('ABORTED', 'upload aborted', 0));
    };

    const form = new FormData();
    form.append('file', file, file.name);
    xhr.send(form);
  });
}

/** Deletes one compose attachment upload (`DELETE /api/v1/compose/uploads/{id}`). */
export function deleteComposeUpload(client: ComposeTransport, id: string): Promise<void> {
  return client.delete(`${COMPOSE_UPLOADS_PATH}/${encodeURIComponent(id)}`);
}

/**
 * Fetches recipient autocomplete suggestions (`GET /api/v1/contacts/suggest?q=&limit=`).
 * `q` may be `''` (still sent as `q=`): the server then returns the contacts the
 * user most recently wrote to. Returns the unwrapped `ContactSuggestion[]` array.
 */
export async function suggestContacts(
  client: ComposeTransport,
  q: string,
  limit?: number,
): Promise<ContactSuggestion[]> {
  const query = new URLSearchParams({ q });
  if (limit !== undefined) query.set('limit', String(limit));
  const payload = await client.get<ContactsSuggestData>(`${CONTACTS_SUGGEST_PATH}?${query.toString()}`);
  return payload.contacts;
}
