// M4 surface: managing the gy_pat_ tokens AI agents use. These endpoints only
// accept a human session (an agent token gets 403 ERR_AGENT_FORBIDDEN_TOKEN_ADMIN).
// Like m3-actions.ts, this module only shapes payloads and builds paths; auth,
// CSRF, refresh and error decoding stay in core.ts's UnifoldTransport.request.
import type { components } from '../types/openapi';
import { UnifoldApiError } from './core';
import type { M3Transport } from './m3-actions';

type S = components['schemas'];

export type AgentToken = S['AgentToken'];
export type AgentPermissionLevel = AgentToken['permission_level'];
export type AgentTokenList = S['AgentTokenList'];
/**
 * openapi-typescript marks `require_send_approval` required because the spec
 * gives it `default: true`; the backend treats omission as true, so it is
 * optional here.
 */
export type CreateAgentTokenInput = Omit<S['CreateAgentTokenRequest'], 'require_send_approval'> & {
  require_send_approval?: boolean;
};
export type UpdateAgentTokenInput = S['UpdateAgentTokenRequest'];
/** The created token plus its plaintext `token`, which is returned only once. */
export type CreateAgentTokenResult = S['CreateAgentTokenResponse'];

/** The slice of the client the agent helpers need (same as the M3 helpers). */
export type AgentTransport = M3Transport;

const BASE = '/api/v1/agent-tokens';

function tokenPath(id: string): string {
  return `${BASE}/${encodeURIComponent(id)}`;
}

/** Copies only the fields the caller set, so omitted ones keep server defaults. */
function definedFields<T extends object>(input: T): T {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    if (value !== undefined) out[key] = value;
  }
  return out as T;
}

/** Every token of the caller, newest first; never contains plaintext or hashes. */
export function listAgentTokens(client: AgentTransport): Promise<AgentTokenList> {
  return client.get<AgentTokenList>(BASE);
}

/**
 * Issues a token. Omitted optional fields take the backend defaults
 * (all mailboxes, send approval required, daily limit 50, never expires).
 * Show `result.token` to the user right away: it cannot be fetched again.
 */
export function createAgentToken(
  client: AgentTransport,
  input: CreateAgentTokenInput,
): Promise<CreateAgentTokenResult> {
  return client.post<CreateAgentTokenResult>(BASE, definedFields(input));
}

/** Partially updates one token; fields left undefined are not sent and stay unchanged. */
export function updateAgentToken(
  client: AgentTransport,
  id: string,
  patch: UpdateAgentTokenInput,
): Promise<AgentToken> {
  return client.patch<AgentToken>(tokenPath(id), definedFields(patch));
}

/** Revokes one token at once; revoking again is idempotent and keeps the first revoked_at. */
export function revokeAgentToken(client: AgentTransport, id: string): Promise<AgentToken> {
  return client.delete<AgentToken>(tokenPath(id));
}

// ---- outbound approvals & audit logs (human session only, never an agent) ----

export type ApprovalStatus = S['ApprovalStatus'];
export type OutboundApproval = S['OutboundApproval'];
export type ApprovalListItem = S['ApprovalListItem'];
export type ApprovalListResult = S['ApprovalList'];
/** One approval plus the full, untruncated body that would be sent. */
export type ApprovalDetail = S['ApprovalDetail'];
export type AuditLogEntry = S['AuditLogEntry'];
export type AuditLogListResult = S['AuditLogList'];

/** Query of GET /api/v1/approvals; unset fields are left out of the URL. */
export interface ListApprovalsParams {
  status?: ApprovalStatus;
  limit?: number;
  offset?: number;
}

/** Query of GET /api/v1/audit-logs; unset fields are left out of the URL. */
export interface ListAuditLogsParams {
  limit?: number;
  offset?: number;
  action?: string;
}

/** Backend error codes of the approval/audit/send flow, keyed by what the UI shows. */
export const AGENT_ERROR_CODES = {
  forbiddenApproval: 'ERR_AGENT_FORBIDDEN_APPROVAL',
  forbiddenAuditLog: 'ERR_AGENT_FORBIDDEN_AUDIT_LOG',
  alreadyDecided: 'ERR_APPROVAL_ALREADY_DECIDED',
  sendFailed: 'ERR_APPROVAL_SEND_FAILED',
  dailyLimit: 'ERR_DAILY_SEND_LIMIT_EXCEEDED',
  bodyMismatch: 'ERR_APPROVAL_BODY_MISMATCH',
} as const;

/** Which approval-flow failure an error is, so the UI can pick its message. */
export type AgentErrorKind = keyof typeof AGENT_ERROR_CODES;

/**
 * Classifies a rejected approval, audit-log or send call. Returns undefined for
 * errors outside this flow (network, 401, validation...). A 409 without a code
 * still counts as `alreadyDecided`, the only conflict these endpoints return.
 */
export function agentErrorKind(error: unknown): AgentErrorKind | undefined {
  if (!(error instanceof UnifoldApiError)) return undefined;
  for (const [kind, code] of Object.entries(AGENT_ERROR_CODES)) {
    if (error.code === code) return kind as AgentErrorKind;
  }
  return error.status === 409 ? 'alreadyDecided' : undefined;
}

const APPROVALS = '/api/v1/approvals';

function withQuery(path: string, params: Record<string, string | number | undefined>): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') query.set(key, String(value));
  }
  const qs = query.toString();
  return qs ? `${path}?${qs}` : path;
}

/** Approval cards of the caller, newest first, optionally filtered by status. */
export function listApprovals(
  client: AgentTransport,
  params: ListApprovalsParams = {},
): Promise<ApprovalListResult> {
  const { status, limit, offset } = params;
  return client.get<ApprovalListResult>(withQuery(APPROVALS, { status, limit, offset }));
}

/** One approval with its full body (human reviewers only); 404 if not the caller's. */
export function getApproval(client: AgentTransport, id: string): Promise<ApprovalDetail> {
  return client.get<ApprovalDetail>(`${APPROVALS}/${encodeURIComponent(id)}`);
}

/** Approves and sends one pending mail; 409 if decided or bodies differ, 502 if SMTP failed. */
export function approveApproval(client: AgentTransport, id: string): Promise<OutboundApproval> {
  return client.post<OutboundApproval>(`${APPROVALS}/${encodeURIComponent(id)}/approve`);
}

/** Rejects one pending mail without sending it; 409 if already decided. */
export function rejectApproval(client: AgentTransport, id: string): Promise<OutboundApproval> {
  return client.post<OutboundApproval>(`${APPROVALS}/${encodeURIComponent(id)}/reject`);
}

/** One page of the caller's audit trail, newest first; detail_json is redacted. */
export function listAuditLogs(
  client: AgentTransport,
  params: ListAuditLogsParams = {},
): Promise<AuditLogListResult> {
  const { limit, offset, action } = params;
  return client.get<AuditLogListResult>(withQuery('/api/v1/audit-logs', { limit, offset, action }));
}
