import { describe, expect, it, vi } from 'vitest';
import {
  BACKUP_ERROR_CODES,
  BACKUP_SNAPSHOT_PATH,
  UnifoldApiError,
  UnifoldClient,
  backupErrorKind,
  exportBackup,
  importBackup,
  type BackupErrorKind,
  type BackupPackage,
  type SystemTransport,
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

const PKG: BackupPackage = {
  format: 'unifold-backup-v1', kdf: 'argon2id', salt: 'c2FsdA==', nonce: 'bm9uY2U=', ciphertext: 'Y2lwaGVy',
};

describe('exportBackup', () => {
  it('POSTs both passwords with the CSRF header and unwraps the envelope', async () => {
    const calls = mockFetch({ data: { filename: 'unifold-config-20261111.unifold.enc', package: PKG }, error: null });
    const client = new UnifoldClient({ baseUrl: 'https://mail.example.com/', fetch: calls, csrfToken: 'csrf-1' });

    const result = await client.exportBackup({ current_password: 'login-pw', backup_password: 'backup-pw-8' });

    expect(result.filename).toBe('unifold-config-20261111.unifold.enc');
    expect(result.package).toEqual(PKG);
    const call = lastCall(calls);
    expect(call.url).toBe('https://mail.example.com/api/v1/system/backup/export');
    expect(call.method).toBe('POST');
    expect(call.body).toEqual({ current_password: 'login-pw', backup_password: 'backup-pw-8' });
    expect(call.headers['X-CSRF-Token']).toBe('csrf-1');
    expect(call.headers['Content-Type']).toBe('application/json');
  });

  it('works on any transport slice', async () => {
    const post = vi.fn(async () => ({ filename: 'f.enc', package: PKG }));
    const transport = { get: vi.fn(), post, patch: vi.fn(), delete: vi.fn() } as unknown as SystemTransport;

    await exportBackup(transport, { current_password: 'a', backup_password: 'bbbbbbbb' });

    expect(post).toHaveBeenCalledWith('/api/v1/system/backup/export', {
      current_password: 'a', backup_password: 'bbbbbbbb',
    });
  });

  it('rejects with the backend error code, e.g. a wrong login password', async () => {
    const calls = mockFetch({ data: null, error: { code: 'INVALID_CREDENTIALS', message: 'bad' } }, 401);
    const client = new UnifoldClient({ fetch: calls, csrfToken: 'csrf-1' });

    const err = await client.exportBackup({ current_password: 'x', backup_password: 'yyyyyyyy' }).catch((e) => e);

    expect(err).toBeInstanceOf(UnifoldApiError);
    expect((err as UnifoldApiError).status).toBe(401);
    expect(backupErrorKind(err)).toBe('invalidCredentials');
  });
});

describe('importBackup', () => {
  it('POSTs the backup password and package with the CSRF header', async () => {
    const payload = { imported: 2, skipped: ['old@example.com'], agent_tokens_not_restored: 3 };
    const calls = mockFetch({ data: payload, error: null });
    const client = new UnifoldClient({ baseUrl: 'https://mail.example.com', fetch: calls, csrfToken: 'csrf-2' });

    const result = await client.importBackup({ backup_password: 'backup-pw-8', package: PKG });

    expect(result).toEqual(payload);
    const call = lastCall(calls);
    expect(call.url).toBe('https://mail.example.com/api/v1/system/backup/import');
    expect(call.method).toBe('POST');
    expect(call.body).toEqual({ backup_password: 'backup-pw-8', package: PKG });
    expect(call.headers['X-CSRF-Token']).toBe('csrf-2');
  });

  it('uses a bearer token instead of CSRF on mobile', async () => {
    const calls = mockFetch({ data: { imported: 0, skipped: [], agent_tokens_not_restored: 0 }, error: null });
    const client = new UnifoldClient({ fetch: calls, token: 'jwt-1', csrfToken: 'csrf-3' });

    await importBackup(client, { backup_password: 'backup-pw-8', package: PKG });

    const call = lastCall(calls);
    expect(call.headers.Authorization).toBe('Bearer jwt-1');
    expect(call.headers['X-CSRF-Token']).toBeUndefined();
  });

  it('surfaces a wrong backup password as decryptFailed', async () => {
    const calls = mockFetch({ data: null, error: { code: 'ERR_BACKUP_DECRYPT_FAILED', message: 'no' } }, 400);
    const client = new UnifoldClient({ fetch: calls, csrfToken: 'csrf-1' });

    const err = await client.importBackup({ backup_password: 'wrong-pw-8', package: PKG }).catch((e) => e);

    expect(backupErrorKind(err)).toBe('decryptFailed');
  });
});

describe('downloadBackupSnapshot', () => {
  function blobResponse(disposition: string | null, status = 200): Response {
    const headers = new Headers({ 'Content-Type': 'application/vnd.sqlite3' });
    if (disposition) headers.set('Content-Disposition', disposition);
    return {
      ok: status >= 200 && status < 300,
      status,
      headers,
      blob: async () => new Blob(['SQLite format 3'], { type: 'application/vnd.sqlite3' }),
      json: async () => ({}),
    } as unknown as Response;
  }

  it('POSTs the login password with the CSRF header and returns the blob', async () => {
    const calls = vi.fn<typeof fetch>(async () =>
      blobResponse('attachment; filename="unifold-snapshot-20261111-101500.db"'));
    const client = new UnifoldClient({ baseUrl: 'https://mail.example.com/', fetch: calls, csrfToken: 'csrf-1' });

    const result = await client.downloadBackupSnapshot('login-pw');

    expect(BACKUP_SNAPSHOT_PATH).toBe('/api/v1/system/backup/snapshot');
    expect(result.filename).toBe('unifold-snapshot-20261111-101500.db');
    expect(await result.blob.text()).toBe('SQLite format 3');
    const [url, init] = calls.mock.calls[0]!;
    expect(String(url)).toBe('https://mail.example.com/api/v1/system/backup/snapshot');
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toEqual({ current_password: 'login-pw' });
    expect((init?.headers as Record<string, string>)['X-CSRF-Token']).toBe('csrf-1');
  });

  it('falls back to unifold-snapshot.db without a usable Content-Disposition', async () => {
    const calls = vi.fn<typeof fetch>(async () => blobResponse(null));
    const client = new UnifoldClient({ fetch: calls });

    expect((await client.downloadBackupSnapshot('login-pw')).filename).toBe('unifold-snapshot.db');
  });

  it('throws INVALID_CREDENTIALS when the login password is wrong', async () => {
    const calls = vi.fn<typeof fetch>(async () => jsonResponse(
      { data: null, error: { code: 'INVALID_CREDENTIALS', message: 'invalid password' } }, 401));
    const client = new UnifoldClient({ fetch: calls });

    const err = await client.downloadBackupSnapshot('wrong-pw').catch((e) => e);

    expect(err).toBeInstanceOf(UnifoldApiError);
    expect(err.code).toBe('INVALID_CREDENTIALS');
    expect(err.status).toBe(401);
    expect(backupErrorKind(err)).toBe('invalidCredentials');
  });

  it('decodes failures through the same path as JSON requests (401 fires onUnauthorized, no blob read)', async () => {
    const envelope = { data: null, error: { code: 'INVALID_CREDENTIALS', message: 'invalid password' } };
    const onUnauthorized = vi.fn();
    const blob = vi.fn();
    const calls = vi.fn<typeof fetch>(async () =>
      ({ ...jsonResponse(envelope, 401), headers: new Headers(), blob } as unknown as Response));
    const client = new UnifoldClient({ fetch: calls, csrfToken: 'csrf-1', onUnauthorized });

    const snapErr = await client.downloadBackupSnapshot('wrong-pw').catch((e) => e);
    const jsonErr = await client.exportBackup({ current_password: 'wrong-pw', backup_password: 'backup-pw-8' })
      .catch((e) => e);

    expect(blob).not.toHaveBeenCalled();
    expect(onUnauthorized).toHaveBeenCalledTimes(2);
    expect([snapErr.code, snapErr.message, snapErr.status]).toEqual([jsonErr.code, jsonErr.message, jsonErr.status]);
  });

  it('maps a busy snapshot to ERR_BACKUP_BUSY and a missing one to HTTP_503', async () => {
    const busy = vi.fn<typeof fetch>(async () => jsonResponse(
      { data: null, error: { code: 'ERR_BACKUP_BUSY', message: 'busy' } }, 429));
    expect(backupErrorKind(await new UnifoldClient({ fetch: busy }).downloadBackupSnapshot('pw').catch((e) => e)))
      .toBe('busy');

    const missing = vi.fn<typeof fetch>(async () => jsonResponse({}, 503));
    const err = await new UnifoldClient({ fetch: missing }).downloadBackupSnapshot('pw').catch((e) => e);
    expect(err.code).toBe('HTTP_503');
    expect(err.status).toBe(503);
  });
});

describe('backupErrorKind', () => {
  const cases: Array<[BackupErrorKind, string, number]> = [
    ['passwordTooShort', 'ERR_BACKUP_PASSWORD_TOO_SHORT', 400],
    ['decryptFailed', 'ERR_BACKUP_DECRYPT_FAILED', 400],
    ['formatInvalid', 'ERR_BACKUP_FORMAT_INVALID', 400],
    ['busy', 'ERR_BACKUP_BUSY', 429],
    ['invalidCredentials', 'INVALID_CREDENTIALS', 401],
    ['forbidden', 'FORBIDDEN', 403],
  ];

  it.each(cases)('maps %s from %s', (kind, code, status) => {
    expect(BACKUP_ERROR_CODES[kind]).toBe(code);
    expect(backupErrorKind(new UnifoldApiError(code, 'x', status))).toBe(kind);
  });

  it('covers exactly the six backup codes', () => {
    expect(Object.keys(BACKUP_ERROR_CODES).sort()).toEqual(cases.map(([kind]) => kind).sort());
  });

  it('returns undefined for codes outside the backup flow', () => {
    expect(backupErrorKind(new UnifoldApiError('RATE_LIMITED', 'x', 429))).toBeUndefined();
    expect(backupErrorKind(new UnifoldApiError('UNAUTHORIZED', 'x', 401))).toBeUndefined();
    expect(backupErrorKind(new UnifoldApiError('ERR_BACKUP_IMPORT_FAILED', 'x', 500))).toBeUndefined();
  });

  it('returns undefined for non-API errors', () => {
    expect(backupErrorKind(new Error('network down'))).toBeUndefined();
    expect(backupErrorKind('ERR_BACKUP_BUSY')).toBeUndefined();
    expect(backupErrorKind(undefined)).toBeUndefined();
  });
});
