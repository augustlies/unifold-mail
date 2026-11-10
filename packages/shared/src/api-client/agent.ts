// M4 surface: managing the gy_pat_ tokens AI agents use. These endpoints only
// accept a human session (an agent token gets 403 ERR_AGENT_FORBIDDEN_TOKEN_ADMIN).
// Like m3-actions.ts, this module only shapes payloads and builds paths; auth,
// CSRF, refresh and error decoding stay in core.ts's UnifoldTransport.request.
import type { components } from '../types/openapi';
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
