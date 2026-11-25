// Types under ../types/openapi.d.ts are generated from docs/openapi.yaml by
// `make gen-api` (openapi-typescript) and are intentionally not committed.
import {
  batchAction as postBatchAction, deleteDraft as removeDraft, deleteSenderRule as dropSenderRule,
  listDrafts as fetchDrafts, listSenderRules as fetchSenderRules, markMessageNotJunk as postNotJunk, recategorizeMessage as postRecategorize,
  saveDraft as persistDraft, sendMessage as postMessage, subscribeEvents as openEventStream,
  updateAccountFolder as patchAccountFolder,
  type BatchActionType, type Draft, type DraftList, type DraftRequest,
  type EventSubscription, type NotJunkResult, type RecategorizeRequest, type RecategorizeResult,
  type SendMessageRequest, type SendResultPayload, type SenderRule, type SubscribeEventsOptions,
} from './m3-actions';
import {
  attachmentDownloadUrl as buildAttachmentDownloadUrl, getMessage as fetchMessage,
  getThread as fetchThread, listFolders as fetchFolders, listMessages as fetchMessages,
  syncAccount as triggerSync, type AttachmentDownloadOptions, type FolderList,
  type ListMessagesParams, type MessageDetail, type MessageList,
  type SyncAccountPayload, type ThreadDetail,
} from './mail';
import {
  createAgentToken as issueAgentToken, listAgentTokens as fetchAgentTokens, revokeAgentToken as dropAgentToken,
  updateAgentToken as patchAgentToken, approveApproval as postApprove, listApprovals as fetchApprovals,
  listAuditLogs as fetchAuditLogs, rejectApproval as postReject, type AgentToken, type AgentTokenList,
  type ApprovalListResult, type AuditLogListResult, type CreateAgentTokenInput, type CreateAgentTokenResult,
  type ListApprovalsParams, type ListAuditLogsParams, type OutboundApproval, type UpdateAgentTokenInput,
  getApproval as fetchApproval, type ApprovalDetail,
} from './agent';
import {
  BACKUP_SNAPSHOT_PATH, exportBackup as postExportBackup, getPreferences as fetchPreferences,
  importBackup as postImportBackup, updatePreferences as patchPreferences,
  type BackupExportPayload, type BackupExportRequest, type BackupImportPayload, type BackupImportRequest,
  type Preferences, type UpdatePreferencesRequest,
} from './system';
import {
  listOAuth2Providers as fetchOAuth2Providers, startOAuth2Authorize as postOAuth2Authorize,
  type OAuth2AuthorizeRequest, type OAuth2AuthorizeResponse, type OAuth2ProviderList,
} from './oauth2';
import {
  activateAIProfile as postActivateAIProfile, copyAIProfile as postCopyAIProfile, createAIProfile as postCreateAIProfile,
  deleteAIProfile as dropAIProfile, deleteAISettings as dropAISettings,
  estimateAIReclassify as fetchAIReclassifyEstimate, getAIReclassify as fetchAIReclassify,
  getAISettings as fetchAISettings, listAIModels as postListAIModels,
  listAIProfiles as fetchAIProfiles, listAIProviders as fetchAIProviders,
  getAICatalog as fetchAICatalog, getAICatalogModels as fetchAICatalogModels,
  listVerificationCodes as fetchVerificationCodes, startAIReclassify as postAIReclassify,
  stopAIReclassify as dropAIReclassify, testAIProfile as postTestAIProfile,
  testAISettings as postTestAISettings, translateMessage as postTranslateMessage,
  updateAIProfile as patchAIProfile, updateAISettings as putAISettings,
  type AIGroupName, type AIModelList, type AIModelListRequest, type AIProfile,
  type AIProfileList, type AIProfileTestResult,
  type AIProviderList, type AIReclassifyEstimate, type AIReclassifyJob,
  type AICatalog, type AICatalogModels,
  type AIReclassifyRange, type AISettings, type AITestResult,
  type CopyAIProfileRequest, type CreateAIProfileRequest, type ListVerificationCodesParams,
  type TestAISettingsRequest, type TranslateMessagePayload, type TranslateMessageRequest,
  type TranslateTargetLocale, type UpdateAIProfileRequest, type UpdateAISettingsRequest,
  type VerificationCodeList,
} from './ai';
import {
  deleteComposeUpload as dropComposeUpload, suggestContacts as fetchContactSuggestions,
  uploadComposeAttachment as postComposeUpload, type ComposeUpload, type ContactSuggestion,
  type UploadProgressCallback,
} from './compose';
import type { components } from '../types/openapi';
import {
  UnifoldApiError, UnifoldTransport,
  type AckBackupPayload, type Account, type AccountList, type AccountPayload,
  type ConnectionRequest, type CreateAccountRequest, type DeletedPayload,
  type DiscoveryConfig, type DiscoveryPayload, type FolderOptionsRequest,
  type HealthPayload, type LoginRequest, type LogoutPayload,
  type PatchAccountRequest, type ProbeResult, type SessionPayload,
  type TotpDisableRequest, type TotpEnablePayload,
  type TotpEnableRequest, type TotpSetupPayload, type TotpStatusPayload,
  type TotpVerifyRequest,
} from './core';

export type {
  AckBackupPayload, Account, AccountList, AccountPayload, ApiError, ConnectionRequest,
  CreateAccountRequest, DeletedPayload, DiscoveryConfig, DiscoveryPayload,
  Envelope, FolderOptionsRequest, HealthPayload, LoginRequest, LogoutPayload,
  PatchAccountRequest, ProbeResult, SessionPayload, SessionState,
  TotpDisableRequest, TotpEnablePayload, TotpEnableRequest, TotpSetupPayload,
  TotpStatusPayload, TotpVerifyRequest, UnifoldClientOptions,
} from './core';
export { UnifoldApiError } from './core';

export type {
  AttachmentDownloadOptions, AttachmentMeta, Folder, FolderList, ListMessagesParams,
  Message, MessageDetail, MessageList, MessageLocation, MessageSummary,
  SyncAccountPayload, ThreadDetail,
} from './mail';

export { attachmentDownloadPath, listMessagesPath } from './mail';
export {
  deleteSenderRule, listSenderRules, markMessageNotJunk, parseEventBlock, recategorizeMessage, reconnectDelay,
  splitEventBlocks, subscribeEvents, type BatchActionPayload, type BatchActionType,
  type Draft, type DraftList, type DraftRequest, type EventFrame, type EventSubscription,
  type EventType, type FolderRole, type NotJunkResult, type ParsedEvent, type RecategorizeRequest,
  type RecategorizeResult, type RecategorizeTarget, type SenderRule,
  type SendMessageRequest, type SendResultPayload, type SubscribeEventsOptions,
  updateAccountFolder,
} from './m3-actions';
export {
  createAgentToken, listAgentTokens, revokeAgentToken, updateAgentToken,
  type AgentPermissionLevel, type AgentToken, type AgentTokenList, type AgentTransport,
  type CreateAgentTokenInput, type CreateAgentTokenResult, type UpdateAgentTokenInput,
  AGENT_ERROR_CODES, agentErrorKind, approveApproval, listApprovals, listAuditLogs, rejectApproval,
  type AgentErrorKind, type ApprovalListItem, type ApprovalListResult, type ApprovalStatus, type AuditLogEntry,
  type AuditLogListResult, type ListApprovalsParams, type ListAuditLogsParams, type OutboundApproval,
  getApproval, type ApprovalDetail,
} from './agent';
export {
  BACKUP_ERROR_CODES, BACKUP_SNAPSHOT_PATH, backupErrorKind, exportBackup, getPreferences, importBackup, updatePreferences,
  type BackupErrorKind, type BackupExportPayload, type BackupExportRequest, type BackupImportPayload,
  type BackupImportRequest, type BackupPackage, type BackupSnapshotRequest, type Preferences,
  type SystemTransport, type UpdatePreferencesRequest,
} from './system';
export { listOAuth2Providers, startOAuth2Authorize, type OAuth2AuthorizeRequest, type OAuth2AuthorizeResponse, type OAuth2Provider, type OAuth2ProviderList } from './oauth2';
export * from './ai';
export * from './compose';

type S = components['schemas'];

/** Detailed system status; only a human session may read it (M5-S04). */
export type SystemStatusPayload = S['SystemStatusPayload'];

/** Body of POST /api/v1/auth/password (M5-S10a); never logged. */
export type ChangePasswordRequest = S['ChangePasswordRequest'];
/** Result of a password change; every session (this one included) is revoked. */
export type ChangePasswordPayload = S['ChangePasswordPayload'];
export type ChangeUsernameRequest = S['ChangeUsernameRequest'];
export type ChangeUsernamePayload = S['ChangeUsernamePayload'];
/** Result of POST /api/v1/auth/sessions/revoke-all. */
export type RevokeSessionsPayload = S['RevokeSessionsPayload'];
export type AuthSessionPayload = S['AuthSession'];

/** Fallback name when the snapshot response carries no usable Content-Disposition. */
const SNAPSHOT_FALLBACK_FILENAME = 'unifold-snapshot.db';

/** Reads `filename="..."` out of a Content-Disposition header, else the fallback. */
function snapshotFilename(header: string | null): string {
  const match = header ? /filename="?([^";]+)"?/i.exec(header) : null;
  const name = match?.[1]?.trim();
  return name ? name : SNAPSHOT_FALLBACK_FILENAME;
}

/**
 * Zero-dependency, strongly typed API client for the Unifold M1 contract.
 * Web callers rely on the httpOnly session cookie plus X-CSRF-Token; mobile
 * callers set `token`/`refreshToken` and get automatic refresh on 401.
 */
export class UnifoldClient extends UnifoldTransport {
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

  setupTOTP(): Promise<TotpSetupPayload> { return this.request<TotpSetupPayload>('/api/v1/auth/totp/setup', 'POST'); }
  enableTOTP(input: TotpEnableRequest): Promise<TotpEnablePayload> { return this.request<TotpEnablePayload>('/api/v1/auth/totp/enable', 'POST', input); }
  disableTOTP(input: TotpDisableRequest): Promise<TotpStatusPayload> { return this.request<TotpStatusPayload>('/api/v1/auth/totp/disable', 'POST', input); }
  refresh(): Promise<SessionPayload> { return this.rotateTokens(); }

  /** Re-checks the current password, sets the new one and signs out every device. */
  changePassword(body: ChangePasswordRequest): Promise<ChangePasswordPayload> { return this.request<ChangePasswordPayload>('/api/v1/auth/password', 'POST', body); }
  changeUsername(body: ChangeUsernameRequest): Promise<ChangeUsernamePayload> { return this.request<ChangeUsernamePayload>('/api/v1/auth/username', 'POST', body); }
  /** Revokes every login session of this user, the current one included. */
  revokeAllSessions(): Promise<RevokeSessionsPayload> { return this.request<RevokeSessionsPayload>('/api/v1/auth/sessions/revoke-all', 'POST'); }
  /** Returns the current authenticated human user's identity and session expiry. */
  getSession(): Promise<AuthSessionPayload> { return this.request<AuthSessionPayload>('/api/v1/auth/session', 'GET'); }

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

  /** Memory, journal mode and master key state; needs a human session. */
  systemStatus(): Promise<SystemStatusPayload> {
    return this.request<SystemStatusPayload>('/api/v1/system/status', 'GET');
  }

  ackMasterKeyBackup(): Promise<AckBackupPayload> {
    return this.request<AckBackupPayload>('/api/v1/system/master-key/ack-backup', 'POST');
  }

  /** Caller's own interface preferences (`locale`); human session only. */
  getPreferences(): Promise<Preferences> { return fetchPreferences(this); }
  /** Updates the caller's interface preferences (`system` | `zh-CN` | `en-US`). */
  updatePreferences(input: UpdatePreferencesRequest): Promise<Preferences> { return patchPreferences(this, input); }

  // ---- backup & restore (M5, human admin session only) ----
  /** Encrypted config transfer package; checks the current login password first. */
  exportBackup(input: BackupExportRequest): Promise<BackupExportPayload> { return postExportBackup(this, input); }
  /** Restores a package with its backup password under this machine's master key. */
  importBackup(input: BackupImportRequest): Promise<BackupImportPayload> { return postImportBackup(this, input); }
  /**
   * Downloads the whole-database snapshot after re-checking the login password
   * (POST + CSRF, so a plain link cannot pull the database). The password is
   * only sent, never stored.
   */
  async downloadBackupSnapshot(currentPassword: string): Promise<{ blob: Blob; filename: string }> {
    const { blob, headers } = await this.requestBlob(
      BACKUP_SNAPSHOT_PATH, 'POST', { current_password: currentPassword });
    return { blob, filename: snapshotFilename(headers.get('Content-Disposition')) };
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
  listOAuth2Providers(): Promise<OAuth2ProviderList> { return fetchOAuth2Providers(this); }
  startOAuth2Authorize(input: OAuth2AuthorizeRequest): Promise<OAuth2AuthorizeResponse> { return postOAuth2Authorize(this, input); }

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
  recategorizeMessage(id: string, request: RecategorizeRequest): Promise<RecategorizeResult> { return postRecategorize(this, id, request); }
  markMessageNotJunk(id: string): Promise<NotJunkResult> { return postNotJunk(this, id); }
  listSenderRules(): Promise<SenderRule[]> { return fetchSenderRules(this); }
  deleteSenderRule(id: string): Promise<{ deleted: true; id: string }> { return dropSenderRule(this, id); }

  /** Opens the SSE stream of this user; the caller closes it on unmount. */
  subscribeEvents(
    onEvent: Parameters<typeof openEventStream>[1],
    options: Omit<SubscribeEventsOptions, 'baseUrl' | 'fetch' | 'token'> = {},
  ): EventSubscription {
    const base = { ...options, baseUrl: this.baseUrl, fetch: this.fetcher, token: this.token };
    return openEventStream(base, onEvent);
  }

  // ---- AI agent tokens (M4, human session only) ----
  listAgentTokens(): Promise<AgentTokenList> { return fetchAgentTokens(this); }
  createAgentToken(input: CreateAgentTokenInput): Promise<CreateAgentTokenResult> { return issueAgentToken(this, input); }
  updateAgentToken(id: string, patch: UpdateAgentTokenInput): Promise<AgentToken> { return patchAgentToken(this, id, patch); }
  revokeAgentToken(id: string): Promise<AgentToken> { return dropAgentToken(this, id); }
  listApprovals(params: ListApprovalsParams = {}): Promise<ApprovalListResult> { return fetchApprovals(this, params); }
  getApproval(id: string): Promise<ApprovalDetail> { return fetchApproval(this, id); }
  approveApproval(id: string): Promise<OutboundApproval> { return postApprove(this, id); }
  rejectApproval(id: string): Promise<OutboundApproval> { return postReject(this, id); }
  listAuditLogs(params: ListAuditLogsParams = {}): Promise<AuditLogListResult> { return fetchAuditLogs(this, params); }
  listAIProviders(): Promise<AIProviderList> { return fetchAIProviders(this); }
  getAICatalog(group?: AIGroupName): Promise<AICatalog> { return fetchAICatalog(this, group); }
  getAICatalogModels(id: string): Promise<AICatalogModels> { return fetchAICatalogModels(this, id); }
  getAISettings(): Promise<AISettings> { return fetchAISettings(this); }
  updateAISettings(input: UpdateAISettingsRequest): Promise<AISettings> { return putAISettings(this, input); }
  deleteAISettings(group?: AIGroupName): Promise<void> { return dropAISettings(this, group); }
  testAISettings(input: TestAISettingsRequest): Promise<AITestResult> { return postTestAISettings(this, input); }
  translateMessage(id: string, targetLocale: TranslateTargetLocale | TranslateMessageRequest): Promise<TranslateMessagePayload> { return postTranslateMessage(this, id, targetLocale); }
  listVerificationCodes(params: ListVerificationCodesParams = {}): Promise<VerificationCodeList> { return fetchVerificationCodes(this, params); }
  estimateAIReclassify(range: AIReclassifyRange): Promise<AIReclassifyEstimate> { return fetchAIReclassifyEstimate(this, range); }
  startAIReclassify(range: AIReclassifyRange): Promise<AIReclassifyJob> { return postAIReclassify(this, range); }
  getAIReclassify(): Promise<AIReclassifyJob> { return fetchAIReclassify(this); }
  stopAIReclassify(): Promise<void> { return dropAIReclassify(this); }
  listAIProfiles(group: AIGroupName): Promise<AIProfileList> { return fetchAIProfiles(this, group); }
  createAIProfile(input: CreateAIProfileRequest): Promise<AIProfile> { return postCreateAIProfile(this, input); }
  updateAIProfile(id: string, input: UpdateAIProfileRequest): Promise<AIProfile> { return patchAIProfile(this, id, input); }
  deleteAIProfile(id: string): Promise<void> { return dropAIProfile(this, id); }
  activateAIProfile(id: string): Promise<AIProfileList> { return postActivateAIProfile(this, id); }
  testAIProfile(id: string): Promise<AIProfileTestResult> { return postTestAIProfile(this, id); }
  copyAIProfile(id: string, input: CopyAIProfileRequest): Promise<AIProfileList> { return postCopyAIProfile(this, id, input); }
  listAIModels(input: AIModelListRequest): Promise<AIModelList> { return postListAIModels(this, input); }
  uploadComposeAttachment(file: File, onProgress?: UploadProgressCallback, signal?: AbortSignal): Promise<ComposeUpload> { return postComposeUpload(this, file, onProgress, signal); }
  deleteComposeUpload(id: string): Promise<void> { return dropComposeUpload(this, id); }
  suggestContacts(q: string, limit?: number): Promise<ContactSuggestion[]> { return fetchContactSuggestions(this, q, limit); }

  // The transport surface the helpers in mail.ts, m3-actions.ts, agent.ts, system.ts and ai.ts build on.
  get<T>(path: string): Promise<T> { return this.request<T>(path, 'GET'); }
  post<T>(path: string, body?: unknown): Promise<T> { return this.request<T>(path, 'POST', body); }
  put<T>(path: string, body?: unknown): Promise<T> { return this.request<T>(path, 'PUT' as 'POST', body); }
  patch<T>(path: string, body?: unknown): Promise<T> { return this.request<T>(path, 'PATCH', body); }
  delete<T = void>(path: string): Promise<T> { return this.request<T>(path, 'DELETE').catch((e) => { if (e instanceof UnifoldApiError && e.status === 204 && e.code === 'EMPTY_RESPONSE') return undefined as T; throw e; }); }
}

export { getAICatalog, getAICatalogModels } from './ai';
export type { AICatalog, AICatalogProvider, AICatalogModel, AICatalogModels } from './ai';
