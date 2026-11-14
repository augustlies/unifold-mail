// M6 surface: AI provider registry, two-group (classify/translate) AI settings,
// connection test, on-demand message translation, and recent verification codes.
import type { components } from '../types/openapi';
import { definedFields } from './core';

type S = components['schemas'];

export type AIProvider = S['AIProvider'];
export type AIProviderList = S['AIProviderList'];
export type AIGroupSettings = S['AIGroupSettings'];
export type AISettings = S['AISettings'];
export type UpdateAIGroupSettings = S['UpdateAIGroupSettings'];
export type UpdateAISettingsRequest = S['UpdateAISettingsRequest'];
export type TestAISettingsRequest = S['TestAISettingsRequest'];
export type AITestResult = S['AITestResult'];
export type TranslateMessageRequest = S['TranslateMessageRequest'];
export type TranslateMessagePayload = S['TranslateMessagePayload'];
export type VerificationCode = S['VerificationCode'];
export type VerificationCodeList = S['VerificationCodeList'];
export type AIReclassifyEstimate = S['AIReclassifyEstimate'];
export type AIReclassifyJob = S['AIReclassifyJob'];
export type StartAIReclassifyRequest = S['StartAIReclassifyRequest'];
export type AIReclassifyRange = StartAIReclassifyRequest['range'];
export type AIGroupName = TestAISettingsRequest['group'];
export type TranslateTargetLocale = TranslateMessageRequest['target_locale'];
export type AIProfileLastTest = S['AIProfileLastTest'];
export type AIProfile = S['AIProfile'];
export type AIProfileList = S['AIProfileList'];
export type CreateAIProfileRequest = S['CreateAIProfileRequest'];
export type UpdateAIProfileRequest = S['UpdateAIProfileRequest'];
export type AIProfileTestResult = S['AIProfileTestResult'];
export type CopyAIProfileRequest = S['CopyAIProfileRequest'];
export type AIModelListRequest = S['AIModelListRequest'];
export type AIModelList = S['AIModelList'];
export type AICatalogProvider = S['AICatalogProvider'];
export type AICatalog = S['AICatalogEnvelope']['data'];
export type AICatalogModel = S['AICatalogModel'];
export type AICatalogModels = S['AICatalogModelsEnvelope']['data'];

/** Optional query parameters for `GET /api/v1/verification-codes`. */
export interface ListVerificationCodesParams {
  withinMinutes?: number;
  limit?: number;
}

/** Transport slice needed by the AI and verification-code helpers. */
export interface AITransport {
  get<T>(path: string): Promise<T>;
  post<T>(path: string, body?: unknown): Promise<T>;
  put<T>(path: string, body?: unknown): Promise<T>;
  patch<T>(path: string, body?: unknown): Promise<T>;
  delete<T = void>(path: string): Promise<T>;
}

const AI_PROVIDERS_PATH = '/api/v1/ai/providers';
const AI_CATALOG_PATH = '/api/v1/ai/catalog';
const AI_SETTINGS_PATH = '/api/v1/ai/settings';
const AI_SETTINGS_TEST_PATH = '/api/v1/ai/settings/test';
const AI_RECLASSIFY_PATH = '/api/v1/ai/reclassify';
const AI_PROFILES_PATH = '/api/v1/ai/profiles';
const AI_MODELS_PATH = '/api/v1/ai/models';
const VERIFICATION_CODES_PATH = '/api/v1/verification-codes';

/** Lists registered AI providers (`GET /api/v1/ai/providers`). */
export function listAIProviders(core: AITransport): Promise<AIProviderList> {
  return core.get<AIProviderList>(AI_PROVIDERS_PATH);
}

/** Reads the AI provider catalog (`GET /api/v1/ai/catalog`). */
export function getAICatalog(core: AITransport, group?: AIGroupName): Promise<AICatalog> {
  const path = group ? `${AI_CATALOG_PATH}?group=${encodeURIComponent(group)}` : AI_CATALOG_PATH;
  return core.get<AICatalog>(path);
}

/** Reads models for a catalog provider (`GET /api/v1/ai/catalog/{id}/models`). */
export function getAICatalogModels(core: AITransport, id: string): Promise<AICatalogModels> {
  return core.get<AICatalogModels>(`${AI_CATALOG_PATH}/${encodeURIComponent(id)}/models`);
}

/** Reads current AI settings (`GET /api/v1/ai/settings`). Never returns plaintext keys. */
export function getAISettings(core: AITransport): Promise<AISettings> {
  return core.get<AISettings>(AI_SETTINGS_PATH);
}

/** Saves AI settings (`PUT /api/v1/ai/settings`); omitted groups stay untouched. */
export function updateAISettings(
  core: AITransport,
  input: UpdateAISettingsRequest,
): Promise<AISettings> {
  return core.put<AISettings>(AI_SETTINGS_PATH, definedFields(input));
}

/** Clears one AI group (`?group=classify|translate`) or both when omitted (`DELETE /api/v1/ai/settings`). */
export function deleteAISettings(
  core: AITransport,
  group?: 'classify' | 'translate',
): Promise<void> {
  const path = group
    ? `${AI_SETTINGS_PATH}?group=${encodeURIComponent(group)}`
    : AI_SETTINGS_PATH;
  return core.delete<void>(path);
}

/** Tests connectivity for one AI group with a fixed sample (`POST /api/v1/ai/settings/test`). */
export function testAISettings(
  core: AITransport,
  input: TestAISettingsRequest,
): Promise<AITestResult> {
  return core.post<AITestResult>(AI_SETTINGS_TEST_PATH, definedFields(input));
}

/** Translates one message's subject and body into `targetLocale` (`POST /api/v1/messages/{id}/translate`). */
export function translateMessage(
  core: AITransport,
  id: string,
  targetLocale: TranslateTargetLocale | TranslateMessageRequest,
): Promise<TranslateMessagePayload> {
  const body: TranslateMessageRequest =
    typeof targetLocale === 'string' ? { target_locale: targetLocale } : targetLocale;
  return core.post<TranslateMessagePayload>(
    `/api/v1/messages/${encodeURIComponent(id)}/translate`,
    body,
  );
}

/** Lists recent verification codes (`GET /api/v1/verification-codes`). */
export function listVerificationCodes(
  core: AITransport,
  params: ListVerificationCodesParams = {},
): Promise<VerificationCodeList> {
  const query = new URLSearchParams();
  if (params.withinMinutes !== undefined) query.set('within_minutes', String(params.withinMinutes));
  if (params.limit !== undefined) query.set('limit', String(params.limit));
  const serialized = query.toString();
  const path = serialized ? `${VERIFICATION_CODES_PATH}?${serialized}` : VERIFICATION_CODES_PATH;
  return core.get<VerificationCodeList>(path);
}

/** Estimates message count and days needed for AI reclassification (`GET /api/v1/ai/reclassify/estimate`). */
export function estimateAIReclassify(
  core: AITransport,
  range: AIReclassifyRange,
): Promise<AIReclassifyEstimate> {
  return core.get<AIReclassifyEstimate>(`${AI_RECLASSIFY_PATH}/estimate?range=${encodeURIComponent(range)}`);
}

/** Starts a background AI reclassification job (`POST /api/v1/ai/reclassify`). */
export function startAIReclassify(
  core: AITransport,
  range: AIReclassifyRange,
): Promise<AIReclassifyJob> {
  return core.post<AIReclassifyJob>(AI_RECLASSIFY_PATH, { range });
}

/** Gets the current or last AI reclassification job (`GET /api/v1/ai/reclassify`). */
export function getAIReclassify(core: AITransport): Promise<AIReclassifyJob> {
  return core.get<AIReclassifyJob>(AI_RECLASSIFY_PATH);
}

/** Stops the active AI reclassification job (`DELETE /api/v1/ai/reclassify`). */
export function stopAIReclassify(core: AITransport): Promise<void> {
  return core.delete<void>(AI_RECLASSIFY_PATH);
}

/** Lists saved AI profiles for one group (`GET /api/v1/ai/profiles?group=`). */
export function listAIProfiles(core: AITransport, group: AIGroupName): Promise<AIProfileList> {
  return core.get<AIProfileList>(`${AI_PROFILES_PATH}?group=${encodeURIComponent(group)}`);
}

/** Creates a saved AI profile (`POST /api/v1/ai/profiles`). */
export function createAIProfile(core: AITransport, input: CreateAIProfileRequest): Promise<AIProfile> {
  return core.post<AIProfile>(AI_PROFILES_PATH, definedFields(input));
}

/** Updates a saved AI profile (`PATCH /api/v1/ai/profiles/{id}`). */
export function updateAIProfile(
  core: AITransport,
  id: string,
  input: UpdateAIProfileRequest,
): Promise<AIProfile> {
  return core.patch<AIProfile>(`${AI_PROFILES_PATH}/${encodeURIComponent(id)}`, definedFields(input));
}

/** Deletes a saved AI profile (`DELETE /api/v1/ai/profiles/{id}`). */
export function deleteAIProfile(core: AITransport, id: string): Promise<void> {
  return core.delete<void>(`${AI_PROFILES_PATH}/${encodeURIComponent(id)}`);
}

/** Activates a saved AI profile (`POST /api/v1/ai/profiles/{id}/activate`). */
export function activateAIProfile(core: AITransport, id: string): Promise<AIProfileList> {
  return core.post<AIProfileList>(`${AI_PROFILES_PATH}/${encodeURIComponent(id)}/activate`);
}

/** Tests connectivity for a saved AI profile (`POST /api/v1/ai/profiles/{id}/test`). */
export function testAIProfile(core: AITransport, id: string): Promise<AIProfileTestResult> {
  return core.post<AIProfileTestResult>(`${AI_PROFILES_PATH}/${encodeURIComponent(id)}/test`);
}

/** Copies a saved AI profile into the other group (`POST /api/v1/ai/profiles/{id}/copy`); returns the target group's list. */
export function copyAIProfile(core: AITransport, id: string, input: CopyAIProfileRequest): Promise<AIProfileList> {
  return core.post<AIProfileList>(`${AI_PROFILES_PATH}/${encodeURIComponent(id)}/copy`, definedFields(input));
}

/** Lists available models for a profile or provider config (`POST /api/v1/ai/models`). */
export function listAIModels(core: AITransport, input: AIModelListRequest): Promise<AIModelList> {
  return core.post<AIModelList>(AI_MODELS_PATH, definedFields(input));
}
