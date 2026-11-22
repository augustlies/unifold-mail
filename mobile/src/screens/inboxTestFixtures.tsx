import { render } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import type { Account, Folder, MessageSummary, UnifoldClient } from '@unifold/shared';


import { SnackbarHost } from '../components/SnackbarHost';
import { ThemeContext, type ThemeContextValue } from '../theme/ThemeProvider';
import { light } from '../theme/tokens';
import type { InboxSelection } from '../components/AccountFolderSheet';
import { InboxScreen } from './InboxScreen';

export const theme: ThemeContextValue = { mode: 'light', scheme: 'light', colors: light, reduceMotion: false, setMode: () => {} };

function makeAccount(overrides: Partial<Account> = {}): Account {
  return {
    id: 'a1',
    user_id: 'u1',
    email_address: 'ada@example.test',
    display_name: '工作邮箱',
    color: light.primary,
    provider_code: 'generic',
    auth_type: 'password',
    imap_host: 'imap.example.test',
    imap_port: 993,
    imap_security: 'tls',
    imap_username: 'ada@example.test',
    send_imap_id: false,
    receive_only: false,
    smtp_host: 'smtp.example.test',
    smtp_port: 465,
    smtp_security: 'tls',
    smtp_username: 'ada@example.test',
    key_version: 1,
    sync_days: 30,
    sync_enabled: true,
    status: 'active',
    last_error: '',
    last_synced_at: 0,
    created_at: 0,
    updated_at: 0,
    ...overrides,
  };
}
function makeFolder({ id, ...overrides }: Partial<Folder> & { id: string }): Folder {
  return {
    id,
    user_id: 'u1',
    account_id: 'a1',
    remote_name: 'INBOX',
    display_name: '收件箱',
    role: 'inbox',
    sync_enabled: true,
    uid_validity: 1,
    uid_next: 1,
    highest_modseq: 1,
    unread_count: 0,
    total_count: 0,
    created_at: 0,
    updated_at: 0,
    ...overrides,
  };
}

export function makeMessage({ id, ...overrides }: Partial<MessageSummary> & { id: string }): MessageSummary {
  return {
    id,
    user_id: 'u1',
    account_id: 'a1',
    folder_id: 'f-inbox',
    remote_uid: 1,
    modseq: 1,
    message_id: `<${id}@example.test>`,
    x_gm_msgid: '',
    x_gm_thrid: '',
    thread_id: id,
    in_reply_to: '',
    references_header: '',
    subject: '（无主题）',
    from_name: '',
    from_address: 'sender@example.test',
    to_json: '[]',
    cc_json: '[]',
    bcc_json: '[]',
    reply_to_json: '[]',
    snippet: '',
    body_fetched: true,
    is_read: true,
    is_starred: false,
    is_answered: false,
    is_draft: false,
    has_attachments: false,
    attachment_names: '',
    size_bytes: 1024,
    sent_at: 0,
    received_at: Date.now() - 120_000,
    created_at: 0,
    updated_at: 0,
    locations: [],
    thread_count: 1,
    ...overrides,
  };
}

const ACCOUNT = makeAccount();
const INBOX_FOLDER = makeFolder({ id: 'f-inbox', unread_count: 2 });
const SENT_FOLDER = makeFolder({ id: 'f-sent', remote_name: 'Sent', display_name: '已发送', role: 'sent' });
const UNREAD = makeMessage({ id: 'm1', from_name: '林晓', subject: '周报：本周进展', snippet: '本周完成了收件箱与筛选', is_read: false });
const READ = makeMessage({ id: 'm2', from_name: '账单中心', subject: '本月账单已出', has_attachments: true, is_read: true });
interface FakeClient {
  client: UnifoldClient;
  listMessages: jest.Mock;
  batchAction: jest.Mock;
  listFolders: jest.Mock;
}

export function fakeClient(messages: MessageSummary[] = [UNREAD, READ]): FakeClient {
  const archive = makeFolder({ id: 'f-archive', role: 'archive' });
  let rows = [...messages];
  const listMessages = jest.fn(async (params?: { folderRole?: string; unreadOnly?: boolean }) => {
    const visible = rows.filter((row) => (params?.folderRole === 'archive' ? row.folder_id === archive.id : row.folder_id !== archive.id) && (!params?.unreadOnly || !row.is_read));
    return { messages: visible, next_cursor: '', total: visible.length };
  });
  const batchAction = jest.fn(async (ids: string[], action: string, target?: string) => {
    rows = rows.map((row) => !ids.includes(row.id) ? row : { ...row,
      is_starred: action === 'star' || (action !== 'unstar' && row.is_starred),
      folder_id: action === 'archive' ? archive.id : target ?? row.folder_id,
      is_read: action === 'mark_read' || (action !== 'mark_unread' && row.is_read),
    });
    return { applied: true, action, count: ids.length };
  });
  const listFolders = jest.fn(async () => ({ folders: [INBOX_FOLDER, SENT_FOLDER, archive], total: 3 }));
  const client = {
    listAccounts: jest.fn(async () => ({ accounts: [ACCOUNT], total: 1 })),
    listFolders,
    listMessages,
    batchAction,
  } as unknown as UnifoldClient;
  return { client, listMessages, batchAction, listFolders };
}

export async function renderInbox(fake: FakeClient, extra?: { initialSelection?: InboxSelection; onSearch?: (id?: string) => void; onBack?: () => void }) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(
    <ThemeContext.Provider value={theme}>
      <QueryClientProvider client={queryClient}>
        <InboxScreen client={fake.client} {...extra} />
        <SnackbarHost />
      </QueryClientProvider>
    </ThemeContext.Provider>,
  );
}
