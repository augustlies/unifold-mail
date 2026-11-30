// M2 mail surface: folders, manual sync, the unified inbox, one message, one
// conversation and the attachment download URL. The transport (auth, CSRF,
// refresh) lives in index.ts; this module only shapes the M2 payloads and
// builds their paths, so index.ts stays inside its line budget.
import type { components } from '../types/openapi';

type S = components['schemas'];

export type Folder = S['Folder'];
export type FolderList = S['FolderList'];
export type SyncAccountPayload = S['SyncAccountPayload'];
export type Message = S['Message'];
export type MessageSummary = S['MessageSummary'];
export type MessageList = S['MessageList'] & {
  total_exact?: boolean;
  has_more?: boolean;
};
export type MessageLocation = S['MessageLocation'];
export type MessageDetail = S['MessageDetail'];
export type MessageDetailPayload = S['MessageDetailPayload'];
export type ThreadDetail = S['ThreadDetail'];
export type ThreadDetailPayload = S['ThreadDetailPayload'];
export type AttachmentMeta = S['AttachmentMeta'];

/** Query parameters of GET /api/v1/messages; q switches the list to a search. */
export interface ListMessagesParams {
  accountId?: string;
  folderRole?: string;
  folderId?: string;
  category?: 'important' | 'promo' | 'billing' | 'otp' | 'other';
  unreadOnly?: boolean;
  q?: string;
  remote?: boolean;
  dedup?: boolean;
  cursor?: string;
  limit?: number;
}

/** Options of the attachment download URL. */
export interface AttachmentDownloadOptions {
  inline?: boolean;
  cid?: string;
  messageId?: string;
}

/** The slice of the client the M2 helpers need: one GET and one POST. */
export interface MailTransport {
  get<T>(path: string): Promise<T>;
  post<T>(path: string): Promise<T>;
}

function encode(value: string): string {
  return encodeURIComponent(value);
}

/** Builds the query string of the unified inbox, skipping unset parameters. */
export function listMessagesPath(params: ListMessagesParams = {}): string {
  const query = new URLSearchParams();
  const accountId = params.accountId?.trim();
  if (accountId) query.set('account_id', accountId);
  const folderRole = params.folderRole?.trim();
  if (folderRole) query.set('folder_role', folderRole);
  const folderId = params.folderId?.trim();
  if (folderId) query.set('folder_id', folderId);
  if (params.category) query.set('category', params.category);
  if (params.unreadOnly) query.set('unread_only', 'true');
  const q = params.q?.trim();
  if (q) query.set('q', q);
  if (params.remote) query.set('remote', 'true');
  if (params.dedup !== undefined) query.set('dedup', params.dedup ? 'true' : 'false');
  const cursor = params.cursor?.trim();
  if (cursor) query.set('cursor', cursor);
  if (params.limit !== undefined) query.set('limit', String(params.limit));
  const serialized = query.toString();
  return serialized ? `/api/v1/messages?${serialized}` : '/api/v1/messages';
}

/** Builds the download URL of one attachment, with its inline/cid options. */
export function attachmentDownloadPath(id: string, opts: AttachmentDownloadOptions = {}): string {
  const query = new URLSearchParams();
  if (opts.inline) query.set('inline', '1');
  const cid = opts.cid?.trim();
  if (cid) query.set('cid', cid);
  const messageId = opts.messageId?.trim();
  if (messageId) query.set('message_id', messageId);
  const serialized = query.toString();
  const base = `/api/v1/attachments/${encode(id)}/download`;
  return serialized ? `${base}?${serialized}` : base;
}

/** Folders of one mailbox, with their unread counters. */
export function listFolders(client: MailTransport, accountId: string): Promise<FolderList> {
  return client.get<FolderList>(`/api/v1/accounts/${encode(accountId)}/folders`);
}

/** Triggers the incremental sync of one mailbox and returns its state summary. */
export function syncAccount(client: MailTransport, accountId: string): Promise<SyncAccountPayload> {
  return client.post<SyncAccountPayload>(`/api/v1/accounts/${encode(accountId)}/sync`);
}

/** One page of the unified inbox, or the hits of a search when q is set. */
export function listMessages(
  client: MailTransport,
  params: ListMessagesParams = {},
): Promise<MessageList> {
  return client.get<MessageList>(listMessagesPath(params));
}

/** One message with its body and its attachment metadata. */
export async function getMessage(client: MailTransport, id: string): Promise<MessageDetail> {
  const payload = await client.get<MessageDetailPayload>(`/api/v1/messages/${encode(id)}`);
  return payload.message;
}

/** One conversation, oldest message first. */
export async function getThread(client: MailTransport, threadId: string): Promise<ThreadDetail> {
  const payload = await client.get<ThreadDetailPayload>(`/api/v1/threads/${encode(threadId)}`);
  return payload.thread;
}

/** The URL a browser or an <img> tag can fetch one attachment from. */
export function attachmentDownloadUrl(
  baseUrl: string,
  id: string,
  opts: AttachmentDownloadOptions = {},
): string {
  return `${baseUrl.replace(/\/+$/, '')}${attachmentDownloadPath(id, opts)}`;
}
