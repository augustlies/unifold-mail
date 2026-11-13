import { describe, expect, it, vi } from 'vitest';
import {
  UnifoldApiError,
  UnifoldClient,
  type Account,
  type DiscoveryConfig,
  type FolderList,
  type Message,
  type MessageDetail,
  type MessageList,
  type ThreadDetail,
} from './index';
import { attachmentDownloadPath, listMessagesPath } from './mail';

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response;
}

function mockFetch(...responses: Array<{ body: unknown; status?: number }>) {
  let index = 0;
  return vi.fn<typeof fetch>(async () => {
    const item = responses[Math.min(index, responses.length - 1)];
    index += 1;
    if (!item) throw new Error('no mocked response left');
    return jsonResponse(item.body, item.status ?? 200);
  });
}

const session = {
  require_totp: false,
  client: 'web' as const,
  expires_at: 1_700_000_000_000,
  csrf_token: 'csrf-from-login',
};

const account: Account = {
  id: '6f1c2d3e-4a5b-4c6d-8e9f-0a1b2c3d4e5f', user_id: '11111111-2222-3333-4444-555555555555',
  email_address: 'me@163.com', display_name: '网易邮箱', color: '#E60012',
  provider_code: 'netease-163', auth_type: 'password', imap_host: 'imap.163.com',
  imap_port: 993, imap_security: 'tls', imap_username: 'me@163.com', send_imap_id: true,
  receive_only: false, smtp_host: 'smtp.163.com', smtp_port: 465, smtp_security: 'tls',
  smtp_username: 'me@163.com', key_version: 1, sync_days: 30, sync_enabled: true,
  status: 'active', last_error: '', last_synced_at: 0,
  created_at: 1_700_000_000_000, updated_at: 1_700_000_000_000,
};

const discovery: DiscoveryConfig = {
  email_address: 'me@example.edu.cn',
  domain: 'example.edu.cn',
  provider_code: 'tencent-exmail',
  source: 'mx',
  imap: { host: 'imap.exmail.qq.com', port: 993, security: 'tls', username: 'me@example.edu.cn' },
  smtp: { host: 'smtp.exmail.qq.com', port: 465, security: 'tls', username: 'me@example.edu.cn' },
  send_imap_id: false,
  guide: {
    title_zh: '如何获取授权码',
    steps_zh: ['登录网页版邮箱', '开启 IMAP 并生成授权码'],
    title_en: 'How to get an app password',
    steps_en: ['Sign in to webmail', 'Enable IMAP and create a password'],
  },
};

/** A stored message header, the shape the reader renders above the body. */
function messageHeader(): Message {
  return {
    id: 'message-0', user_id: '11111111-2222-3333-4444-555555555555',
    account_id: 'account-1', folder_id: 'folder-1', remote_uid: 42, modseq: 0,
    message_id: '<invoice@example.edu.cn>', x_gm_msgid: '', x_gm_thrid: '',
    thread_id: 'thread-1', in_reply_to: '', references_header: '',
    subject: '增值税电子普通发票通知', from_name: '财务处', from_address: 'finance@example.edu.cn',
    to_json: '[]', cc_json: '[]', bcc_json: '[]', reply_to_json: '[]',
    snippet: '您的增值税电子普通发票已开具', body_fetched: false, is_read: false,
    is_starred: false, is_answered: false, is_draft: false, has_attachments: false,
    attachment_names: '', size_bytes: 2048, sent_at: 1_700_000_000_000,
    received_at: 1_700_000_000_000, created_at: 1_700_000_000_000,
    updated_at: 1_700_000_000_000,
  };
}

describe('UnifoldClient', () => {
  it('logs in with JSON credentials and the cookie session flag', async () => {
    const calls = mockFetch({ body: { data: session, error: null } });
    const client = new UnifoldClient({ baseUrl: 'https://mail.example.com/', fetch: calls });

    const result = await client.login({ username: 'admin', password: 'hunter2' });

    expect(result.require_totp).toBe(false);
    expect(calls).toHaveBeenCalledTimes(1);
    const [url, init] = calls.mock.calls[0]!;
    expect(url).toBe('https://mail.example.com/api/v1/auth/login');
    expect(init?.method).toBe('POST');
    expect(init?.credentials).toBe('include');
    expect(JSON.parse(String(init?.body))).toEqual({ username: 'admin', password: 'hunter2' });
  });

  it('verifies a TOTP ticket and keeps the returned access token', async () => {
    const calls = mockFetch(
      { body: { data: { require_totp: true, totp_ticket: 'ticket-1' }, error: null } },
      {
        body: {
          data: { require_totp: false, client: 'mobile', expires_at: 2, access_token: 'access-2' },
          error: null,
        },
      },
    );
    const client = new UnifoldClient({ baseUrl: 'https://mail.example.com', fetch: calls });

    const challenge = await client.login({ username: 'admin', password: 'hunter2' });
    expect(challenge.require_totp).toBe(true);

    const verified = await client.verifyTOTP({ totp_ticket: challenge.totp_ticket!, code: '123456' });
    expect(verified.access_token).toBe('access-2');
    expect(JSON.parse(String(calls.mock.calls[1]![1]?.body))).toEqual({
      totp_ticket: 'ticket-1',
      code: '123456',
    });
  });

  it('unwraps the autodiscover config from the data envelope', async () => {
    const calls = mockFetch({ body: { data: { config: discovery }, error: null } });
    const client = new UnifoldClient({ fetch: calls });

    const config = await client.autodiscover('me@example.edu.cn');

    expect(config.provider_code).toBe('tencent-exmail');
    expect(config.source).toBe('mx');
    expect(calls.mock.calls[0]![0]).toBe('/api/v1/accounts/autodiscover');
  });

  it('parses the account list without any credential fields', async () => {
    const calls = mockFetch({ body: { data: { accounts: [account], total: 1 }, error: null } });
    const client = new UnifoldClient({ fetch: calls });

    const list = await client.listAccounts();

    expect(list.total).toBe(1);
    expect(list.accounts[0]?.email_address).toBe('me@163.com');
    expect(Object.keys(list.accounts[0] ?? {})).not.toContain('encrypted_credential');
    expect(Object.keys(list.accounts[0] ?? {})).not.toContain('encrypted_dek');
  });

  it('sends X-CSRF-Token on unsafe methods when a token is known', async () => {
    const calls = mockFetch({
      body: { data: { acknowledged: true, master_key_unbacked_up: false }, error: null },
    });
    const client = new UnifoldClient({ fetch: calls, csrfToken: 'csrf-9' });

    await client.ackMasterKeyBackup();

    const headers = calls.mock.calls[0]![1]?.headers as Record<string, string>;
    expect(headers['X-CSRF-Token']).toBe('csrf-9');
  });

  it('refreshes once on 401 and retries with the new bearer token', async () => {
    const calls = mockFetch(
      { body: { data: null, error: { code: 'UNAUTHORIZED', message: 'expired' } }, status: 401 },
      {
        body: {
          data: {
            require_totp: false,
            client: 'mobile',
            expires_at: 2,
            access_token: 'fresh-token',
            refresh_token: 'rt-2',
          },
          error: null,
        },
      },
      { body: { data: { accounts: [], total: 0 }, error: null } },
    );
    const client = new UnifoldClient({
      baseUrl: 'https://mail.example.com',
      fetch: calls,
      refreshToken: 'rt-1',
    });

    const list = await client.listAccounts();

    expect(list.total).toBe(0);
    expect(calls).toHaveBeenCalledTimes(3);
    expect(calls.mock.calls[1]![0]).toBe('https://mail.example.com/api/v1/auth/refresh');
    expect(JSON.parse(String(calls.mock.calls[1]![1]?.body))).toEqual({ refresh_token: 'rt-1' });
    const retryHeaders = calls.mock.calls[2]![1]?.headers as Record<string, string>;
    expect(retryHeaders.Authorization).toBe('Bearer fresh-token');
  });

  it('lists the folders of one mailbox', async () => {
    const folders: FolderList = {
      folders: [
        {
          id: 'folder-1', user_id: '11111111-2222-3333-4444-555555555555',
          account_id: 'account-1', remote_name: 'INBOX', display_name: '收件箱',
          role: 'inbox', sync_enabled: true, uid_validity: 1, uid_next: 42,
          highest_modseq: 0, unread_count: 3, total_count: 40,
          created_at: 1_700_000_000_000, updated_at: 1_700_000_000_000,
        },
      ],
      total: 1,
    };
    const calls = mockFetch({ body: { data: folders, error: null } });
    const client = new UnifoldClient({ baseUrl: 'https://mail.example.com', fetch: calls });

    const result = await client.listFolders('account-1');

    expect(result.total).toBe(1);
    expect(result.folders[0]?.role).toBe('inbox');
    expect(calls.mock.calls[0]![0]).toBe('https://mail.example.com/api/v1/accounts/account-1/folders');
    expect(calls.mock.calls[0]![1]?.method).toBe('GET');
  });

  it('triggers a manual sync of one mailbox', async () => {
    const calls = mockFetch({
      body: {
        data: {
          account_id: 'account-1', status: 'ok', message: 'the mailbox is up to date',
          synced: true, started_at: 1_700_000_000_000,
        },
        error: null,
      },
    });
    const client = new UnifoldClient({ fetch: calls, csrfToken: 'csrf-9' });

    const result = await client.syncAccount('account-1');

    expect(result.synced).toBe(true);
    expect(calls.mock.calls[0]![0]).toBe('/api/v1/accounts/account-1/sync');
    expect(calls.mock.calls[0]![1]?.method).toBe('POST');
    const headers = calls.mock.calls[0]![1]?.headers as Record<string, string>;
    expect(headers['X-CSRF-Token']).toBe('csrf-9');
  });

  it('builds the unified inbox query with q, remote and the cursor', async () => {
    const calls = mockFetch({
      body: { data: { messages: [], next_cursor: 'cursor-2', total: 0, engine: 'scan' }, error: null },
    });
    const client = new UnifoldClient({ baseUrl: 'https://mail.example.com/', fetch: calls });

    const result = await client.listMessages({
      q: '发票', remote: true, unreadOnly: true, cursor: 'cursor-1', limit: 20,
    });

    expect(result.next_cursor).toBe('cursor-2');
    expect(result.engine).toBe('scan');
    const url = String(calls.mock.calls[0]![0]);
    const query = new URLSearchParams(url.split('?')[1] ?? '');
    expect(url.startsWith('https://mail.example.com/api/v1/messages?')).toBe(true);
    expect(query.get('q')).toBe('发票');
    expect(query.get('remote')).toBe('true');
    expect(query.get('unread_only')).toBe('true');
    expect(query.get('cursor')).toBe('cursor-1');
    expect(query.get('limit')).toBe('20');
  });

  it('defaults the inbox to all accounts and dedup on', async () => {
    const calls = mockFetch({
      body: { data: { messages: [], next_cursor: '', total: 0 }, error: null },
    });
    const client = new UnifoldClient({ fetch: calls });

    await client.listMessages();

    expect(calls.mock.calls[0]![0]).toBe('/api/v1/messages');
  });

  it('fetches one message with its body and attachments', async () => {
    const detail: MessageDetail = {
      message: { ...messageHeader(), id: 'message-1' },
      body_plain: '正文',
      body_html: '<p>正文</p>',
      attachments: [],
    };
    const calls = mockFetch({ body: { data: { message: detail }, error: null } });
    const client = new UnifoldClient({ fetch: calls });

    const result = await client.getMessage('message-1');

    expect(result.body_plain).toBe('正文');
    expect(result.message.id).toBe('message-1');
    expect(calls.mock.calls[0]![0]).toBe('/api/v1/messages/message-1');
  });

  it('fetches one conversation oldest first', async () => {
    const part = (id: string, body: string) => ({
      message: { ...messageHeader(), id }, body_plain: body, body_html: '', attachments: [],
    });
    const thread: ThreadDetail = {
      thread_id: 'thread-1',
      messages: [part('message-1', '一'), part('message-2', '二')],
    };
    const calls = mockFetch({ body: { data: { thread }, error: null } });
    const client = new UnifoldClient({ fetch: calls });

    const result = await client.getThread('thread-1');

    expect(result.messages.map((item) => item.message.id)).toEqual(['message-1', 'message-2']);
    expect(calls.mock.calls[0]![0]).toBe('/api/v1/threads/thread-1');
  });

  it('builds the attachment download URL with inline and cid options', () => {
    const client = new UnifoldClient({ baseUrl: 'https://mail.example.com/' });
    const base = 'https://mail.example.com/api/v1/attachments/att-1/download';

    expect(client.attachmentDownloadUrl('att-1')).toBe(base);
    expect(client.attachmentDownloadUrl('att-1', { inline: true })).toBe(`${base}?inline=1`);
    expect(client.attachmentDownloadUrl('att-1', { cid: 'logo@unifold', messageId: 'message-1' })).toBe(
      `${base}?cid=logo%40unifold&message_id=message-1`,
    );
  });

  it('encodes ids in the mail paths', () => {
    expect(listMessagesPath({ accountId: 'all', folderRole: 'inbox', dedup: false })).toBe(
      '/api/v1/messages?account_id=all&folder_role=inbox&dedup=false',
    );
    expect(attachmentDownloadPath('a/b')).toBe('/api/v1/attachments/a%2Fb/download');
  });

  it('surfaces the backend error code and status', async () => {
    const calls = mockFetch({
      body: { data: null, error: { code: 'RATE_LIMITED', message: 'too many attempts' } },
      status: 429,
    });
    const client = new UnifoldClient({ fetch: calls });

    await expect(client.login({ username: 'admin', password: 'bad' })).rejects.toMatchObject({
      code: 'RATE_LIMITED',
      status: 429,
    });
    await expect(client.login({ username: 'admin', password: 'bad' })).rejects.toBeInstanceOf(
      UnifoldApiError,
    );
  });

  it('calls AI reclassify endpoints with expected paths and methods', async () => {
    const calls = mockFetch({ body: { data: { status: 'none' }, error: null } });
    const client = new UnifoldClient({ fetch: calls });
    await client.estimateAIReclassify('7d'); await client.startAIReclassify('30d');
    await client.getAIReclassify(); await client.stopAIReclassify();
    expect(calls.mock.calls.map((c) => [c[0], c[1]?.method])).toEqual([
      ['/api/v1/ai/reclassify/estimate?range=7d', 'GET'],
      ['/api/v1/ai/reclassify', 'POST'],
      ['/api/v1/ai/reclassify', 'GET'],
      ['/api/v1/ai/reclassify', 'DELETE'],
    ]);
  });
});
