// M5 surface: cross-machine config transfer package and whole-database snapshot.
// These endpoints only accept a human admin session (agent tokens get 401).
// Like agent.ts, this module only shapes payloads and builds paths; auth,
// CSRF, refresh and error decoding stay in core.ts's UnifoldTransport.request.
import type { components } from '../types/openapi';
import { UnifoldApiError } from './core';
import type { M3Transport } from './m3-actions';

type S = components['schemas'];

/** The encrypted outer envelope (the exported file's content). */
export type BackupPackage = S['BackupPackage'];
export type BackupExportRequest = S['BackupExportRequest'];
/** Suggested `filename` plus the encrypted `package`. */
export type BackupExportPayload = S['BackupExportPayload'];
export type BackupImportRequest = S['BackupImportRequest'];
/** Restored account count, skipped addresses and the agent tokens left behind. */
export type BackupImportPayload = S['BackupImportPayload'];

/** The slice of the client the backup helpers need (same as the M3 helpers). */
export type SystemTransport = M3Transport;

const BACKUP = '/api/v1/system/backup';
/** GET path of the SQLite snapshot download (relative to the API base URL). */
export const BACKUP_SNAPSHOT_PATH = `${BACKUP}/snapshot`;

/**
 * Exports the config transfer package after checking the current login
 * password. The backup password (≥ 8 characters) is the only protection of the
 * mailbox credentials inside, so never log or store it.
 */
export function exportBackup(
  client: SystemTransport,
  input: BackupExportRequest,
): Promise<BackupExportPayload> {
  return client.post<BackupExportPayload>(`${BACKUP}/export`, input);
}

/** Restores a package with its backup password; existing addresses are skipped. */
export function importBackup(
  client: SystemTransport,
  input: BackupImportRequest,
): Promise<BackupImportPayload> {
  return client.post<BackupImportPayload>(`${BACKUP}/import`, input);
}

/**
 * Absolute URL of the snapshot download for `<a href download>`; the browser
 * sends the session cookie itself, so no request is made here.
 */
export function backupSnapshotUrl(baseUrl: string): string {
  return `${baseUrl.replace(/\/+$/, '')}${BACKUP_SNAPSHOT_PATH}`;
}

/** Backend error codes of the backup flow, keyed by what the UI shows. */
export const BACKUP_ERROR_CODES = {
  passwordTooShort: 'ERR_BACKUP_PASSWORD_TOO_SHORT',
  decryptFailed: 'ERR_BACKUP_DECRYPT_FAILED',
  formatInvalid: 'ERR_BACKUP_FORMAT_INVALID',
  busy: 'ERR_BACKUP_BUSY',
  invalidCredentials: 'INVALID_CREDENTIALS',
  forbidden: 'FORBIDDEN',
} as const;

/** Which backup failure an error is, so the UI can pick its message. */
export type BackupErrorKind = keyof typeof BACKUP_ERROR_CODES;

/**
 * Classifies a rejected export/import call. Returns undefined for errors
 * outside this flow (network, UNAUTHORIZED, RATE_LIMITED, 5xx...).
 */
export function backupErrorKind(error: unknown): BackupErrorKind | undefined {
  if (!(error instanceof UnifoldApiError)) return undefined;
  for (const [kind, code] of Object.entries(BACKUP_ERROR_CODES)) {
    if (error.code === code) return kind as BackupErrorKind;
  }
  return undefined;
}
