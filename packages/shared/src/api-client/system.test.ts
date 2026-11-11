import { describe, expect, it, vi } from 'vitest';
import {
  BACKUP_ERROR_CODES,
  BACKUP_SNAPSHOT_PATH,
  UnifoldApiError,
  UnifoldClient,
  backupErrorKind,
  backupSnapshotUrl,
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

describe('backupSnapshotUrl', () => {
  it('joins the base URL and the snapshot path without double slashes', () => {
    expect(BACKUP_SNAPSHOT_PATH).toBe('/api/v1/system/backup/snapshot');
    expect(backupSnapshotUrl('https://mail.example.com')).toBe('https://mail.example.com/api/v1/system/backup/snapshot');
    expect(backupSnapshotUrl('https://mail.example.com///')).toBe('https://mail.example.com/api/v1/system/backup/snapshot');
    expect(backupSnapshotUrl('')).toBe('/api/v1/system/backup/snapshot');
  });

  it('is exposed on the client with its base URL and makes no request', () => {
    const calls = mockFetch({ data: null, error: null });
    const client = new UnifoldClient({ baseUrl: 'https://mail.example.com/', fetch: calls });
    expect(client.backupSnapshotUrl()).toBe('https://mail.example.com/api/v1/system/backup/snapshot');
    expect(new UnifoldClient({ fetch: calls }).backupSnapshotUrl()).toBe('/api/v1/system/backup/snapshot');
    expect(calls).not.toHaveBeenCalled();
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
