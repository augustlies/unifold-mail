import type { components } from '../types/openapi';
import type { M3Transport } from './m3-actions';

type S = components['schemas'];

/** Enabled OAuth2 providers returned by `GET /api/v1/accounts/oauth2/providers`. */
export type OAuth2ProviderList = S['OAuth2ProviderList'];
/** Supported mailbox OAuth2 provider identifier (`google` | `microsoft`). */
export type OAuth2Provider = OAuth2ProviderList['providers'][number];
/** Request body for `POST /api/v1/accounts/oauth2/authorize`. */
export type OAuth2AuthorizeRequest = S['OAuth2AuthorizeRequest'];
/** Response payload containing the provider authorization URL. */
export type OAuth2AuthorizeResponse = S['OAuth2AuthorizeResponse'];

const OAUTH2_BASE = '/api/v1/accounts/oauth2';

/** Lists the OAuth2 providers currently enabled on the server. */
export function listOAuth2Providers(core: M3Transport): Promise<OAuth2ProviderList> {
  return core.get<OAuth2ProviderList>(`${OAUTH2_BASE}/providers`);
}

/** Starts a PKCE OAuth2 authorization flow and returns the provider URL. */
export function startOAuth2Authorize(
  core: M3Transport,
  input: OAuth2AuthorizeRequest,
): Promise<OAuth2AuthorizeResponse> {
  return core.post<OAuth2AuthorizeResponse>(`${OAUTH2_BASE}/authorize`, input);
}
