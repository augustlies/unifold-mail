import { Dimensions, StyleSheet } from 'react-native';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import type { Account, Folder, MessageSummary, UnifoldClient } from '@unifold/shared';

import { swipeIntent } from '../components/MessageRow';
import { SnackbarHost, clearSnackbars } from '../components/SnackbarHost';
import { setMobileLocale } from '../i18n/mobileI18n';
import { ThemeContext, type ThemeContextValue } from '../theme/ThemeProvider';
import { light } from '../theme/tokens';
import { InboxScreen } from './InboxScreen';

// SafeAreaProvider 依赖原生模块，测试里用官方 jest mock 提供固定的 insets / frame。
jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);
// lucide 只发 ESM，jest 默认不转 node_modules；图标不参与断言，全部替换成空组件。
jest.mock('lucide-react-native', () => ({
  Archive: () => null,
  ArrowLeft: () => null,
  CheckCircle2: () => null,
  ChevronDown: () => null,
  FileText: () => null,
  Folder: () => null,
  Inbox: () => null,
  KeyRound: () => null,
  Mail: () => null,
  MailOpen: () => null,
  Paperclip: () => null,
  Pencil: () => null,
  Search: () => null,
  Send: () => null,
  ShieldAlert: () => null,
  Star: () => null,
  Trash2: () => null,
  X: () => null,
}));
// 收件箱点行后要内嵌阅读页，阅读页连带载入原生 WebView；jest 里没有原生模块，换成假实现。
jest.mock('react-native-webview', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  const RN = jest.requireActual<typeof import('react-native')>('react-native');
  return { WebView: (props: Record<string, unknown>) => React.createElement(RN.View, props) };
});

setMobileLocale('zh-CN');

const theme: ThemeContextValue = { mode: 'light', scheme: 'light', colors: light, reduceMotion: false, setMode: () => {} };

function makeAccount(overrides: Partial<Account> = {}): Account {
  return {
    id: 'a1',
    user_id: 'u1',
    email_address: 'ada@example.test',
    display_name: '工作邮箱',
    color: '#2E2963',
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

function makeMessage({ id, ...overrides }: Partial<MessageSummary> & { id: string }): MessageSummary {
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

function fakeClient(messages: MessageSummary[] = [UNREAD, READ]): FakeClient {
  const archive = makeFolder({ id: 'f-archive', role: 'archive' });
  let rows = [...messages];
  const listMessages = jest.fn(async (params?: { folderRole?: string; unreadOnly?: boolean }) => {
    const visible = rows.filter((row) => (params?.folderRole === 'archive' ? row.folder_id === archive.id : row.folder_id !== archive.id) && (!params?.unreadOnly || !row.is_read));
    return { messages: visible, next_cursor: '', total: visible.length };
  });
  const batchAction = jest.fn(async (ids: string[], action: string, target?: string) => {
    rows = rows.map((row) => !ids.includes(row.id) ? row : { ...row,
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

async function renderInbox(fake: FakeClient, extra?: { initialSelection?: { accountId: string | null; folderRole: string }; onSearch?: (id?: string) => void; onBack?: () => void }) {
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

beforeEach(() => clearSnackbars());
afterEach(() => jest.restoreAllMocks());

describe('InboxScreen 统一收件箱', () => {
  it('默认拉「所有收件箱」：不带 accountId，行显示发件人、主题与未读状态', async () => {
    const fake = fakeClient();
    const view = await renderInbox(fake);

    await waitFor(() => expect(view.getByText('周报：本周进展')).toBeTruthy());
    expect(view.getByText('所有收件箱')).toBeTruthy();
    expect(fake.listMessages).toHaveBeenCalledWith(expect.objectContaining({ folderRole: 'inbox', limit: 30 }));
    expect(fake.listMessages.mock.calls[0][0]).not.toHaveProperty('accountId');
    expect(view.getByTestId('message-row-m1').props.accessibilityLabel).toContain('未读');
    expect(view.getByTestId('message-row-m2').props.accessibilityLabel).not.toContain('未读');
  });

  it('空列表给出空态文案，不渲染任何行', async () => {
    const view = await renderInbox(fakeClient([]));

    await waitFor(() => expect(view.getByText('这里还没有邮件')).toBeTruthy());
    expect(view.queryByTestId('inbox-list')?.props.data).toEqual([]);
  });

  it('切换邮箱后按该邮箱拉取，再切文件夹带上 folderId', async () => {
    const fake = fakeClient();
    const view = await renderInbox(fake);
    await waitFor(() => expect(view.getByTestId('message-row-m1')).toBeTruthy());

    await fireEvent.press(view.getByTestId('inbox-switch'));
    await waitFor(() => expect(view.getByTestId('account-sheet-account-a1')).toBeTruthy());
    await fireEvent.press(view.getByTestId('account-sheet-account-a1'));

    await waitFor(() => expect(fake.listMessages).toHaveBeenLastCalledWith(expect.objectContaining({ accountId: 'a1', folderRole: 'inbox' })));
    expect(view.getByText('工作邮箱 · 收件箱')).toBeTruthy();

    await fireEvent.press(view.getByTestId('inbox-switch'));
    await waitFor(() => expect(view.getByTestId('account-sheet-folder-a1-sent')).toBeTruthy());
    await fireEvent.press(view.getByTestId('account-sheet-folder-a1-sent'));

    await waitFor(() =>
      expect(fake.listMessages).toHaveBeenLastCalledWith(expect.objectContaining({ accountId: 'a1', folderRole: 'sent', folderId: 'f-sent' })),
    );
    expect(view.getByText('工作邮箱 · 已发送')).toBeTruthy();
  });

  it('分类 Chip 把 category 传给接口，并在行上标出该分类', async () => {
    const fake = fakeClient();
    const view = await renderInbox(fake);
    await waitFor(() => expect(view.getByTestId('message-row-m1')).toBeTruthy());

    await fireEvent.press(view.getByTestId('inbox-filter-important'));

    await waitFor(() => expect(fake.listMessages).toHaveBeenLastCalledWith(expect.objectContaining({ category: 'important' })));
    await waitFor(() => expect(view.getByTestId('message-row-category-m1')).toBeTruthy());
    expect(view.getByTestId('inbox-filter-important').props.accessibilityState).toMatchObject({ selected: true });
  });

  it('邮箱面板是不透明瓷面（popover 实底 + 釉边），不是半透明磨砂', async () => {
    const view = await renderInbox(fakeClient());
    await waitFor(() => expect(view.getByTestId('message-row-m1')).toBeTruthy());

    await fireEvent.press(view.getByTestId('inbox-switch'));
    await waitFor(() => expect(view.getByTestId('account-sheet')).toBeTruthy());

    const paint = StyleSheet.flatten(view.getByTestId('account-sheet').props.style) as { backgroundColor: string; borderColor: string };
    expect(paint.backgroundColor).toBe(light.popover);
    expect(paint.backgroundColor).not.toBe(light.glassBg);
    expect(paint.borderColor).toBe(light.glassBorder);
  });
});

describe('InboxScreen 整理动作', () => {
  it('无障碍「归档」动作先乐观移除行，再发 batchAction 并给出可撤销 Snackbar', async () => {
    const fake = fakeClient();
    const view = await renderInbox(fake);
    await waitFor(() => expect(view.getByTestId('message-row-m1')).toBeTruthy());

    await fireEvent(view.getByTestId('message-row-m1'), 'accessibilityAction', { nativeEvent: { actionName: 'archive' } });

    await waitFor(() => expect(fake.batchAction).toHaveBeenCalledWith(['m1'], 'archive'));
    expect(view.queryByTestId('message-row-m1')).toBeNull();
    await waitFor(() => expect(view.getByText('已归档')).toBeTruthy());
    expect(view.getByText('撤销')).toBeTruthy();
    await fireEvent.press(view.getByTestId('inbox-switch'));
    await fireEvent.press(await view.findByTestId('account-sheet-folder-a1-archive'));
    expect(await view.findByTestId('message-row-m1')).toBeTruthy();
    await fireEvent.press(view.getByTestId('home-quick-all'));
    await waitFor(() => expect(view.queryByTestId('message-row-m1')).toBeNull());
  });
  it('点「撤销」把邮件移回原文件夹', async () => {
    const fake = fakeClient();
    const view = await renderInbox(fake);
    await waitFor(() => expect(view.getByTestId('message-row-m1')).toBeTruthy());
    await fireEvent(view.getByTestId('message-row-m1'), 'accessibilityAction', { nativeEvent: { actionName: 'archive' } });
    await waitFor(() => expect(view.getByTestId('snackbar-action')).toBeTruthy());
    await fireEvent.press(view.getByTestId('snackbar-action'));
    await waitFor(() => expect(fake.batchAction).toHaveBeenLastCalledWith(['m1'], 'move', 'f-inbox'));
    expect(await view.findByTestId('message-row-m1')).toBeTruthy();
  });
  it('无障碍「标为已读」动作发 mark_read 并即时去掉未读点', async () => {
    const fake = fakeClient();
    const view = await renderInbox(fake);
    await fireEvent.press(view.getByTestId('home-quick-unread'));
    const row = await view.findByTestId('message-row-m1');
    await fireEvent(row, 'accessibilityAction', { nativeEvent: { actionName: 'toggleRead' } });
    await waitFor(() => expect(view.queryByTestId('message-row-m1')).toBeNull());
    await fireEvent.press(view.getByTestId('home-quick-all'));
    expect((await view.findByTestId('message-row-m1')).props.accessibilityLabel).not.toContain('未读');
  });
  it('归档失败时回滚行并提示失败', async () => {
    const fake = fakeClient();
    fake.batchAction.mockRejectedValueOnce(new Error('boom'));
    const view = await renderInbox(fake);
    await waitFor(() => expect(view.getByTestId('message-row-m1')).toBeTruthy());
    await fireEvent(view.getByTestId('message-row-m1'), 'accessibilityAction', { nativeEvent: { actionName: 'archive' } });
    await waitFor(() => expect(view.getByText('整理操作失败，已恢复原状态。')).toBeTruthy());
    expect(view.getByTestId('message-row-m1')).toBeTruthy();
  });
});
describe('MessageRow 滑动手势判定', () => {
  it('左滑过阈值归档、右滑过阈值切换已读、未过阈值回弹', () => {
    expect(swipeIntent(-96)).toBe('archive');
    expect(swipeIntent(96)).toBe('toggleRead');
    expect(swipeIntent(-40)).toBeNull();
    expect(swipeIntent(0)).toBeNull();
  });
});
describe('InboxScreen 大屏双栏', () => {
  it('窗口宽度 ≥840dp 时渲染左列表 + 右阅读位占位', async () => {
    jest.spyOn(Dimensions, 'get').mockReturnValue({ width: 900, height: 1200, scale: 2, fontScale: 1 });
    const view = await renderInbox(fakeClient());
    await waitFor(() => expect(view.getByTestId('inbox-reading-pane')).toBeTruthy());
    expect(view.getByText('从左侧列表选择一封邮件，即可在这里阅读完整对话。')).toBeTruthy();
    expect(view.getByTestId('inbox-list')).toBeTruthy();
  });
  it('窄屏不渲染阅读位', async () => {
    jest.spyOn(Dimensions, 'get').mockReturnValue({ width: 400, height: 800, scale: 2, fontScale: 1 });
    const view = await renderInbox(fakeClient());
    await waitFor(() => expect(view.getByTestId('inbox-list')).toBeTruthy());
    expect(view.queryByTestId('inbox-reading-pane')).toBeNull();
  });
  it('自定义文件夹与虚拟星标带正确参数，搜索带 accountId，返回按钮回首页', async () => {
    const fake = fakeClient();
    (fake.listFolders as jest.Mock).mockResolvedValue({
      folders: [
        { id: 'f-inbox', account_id: 'a1', display_name: '收件箱', full_path: 'INBOX', role: 'inbox', unread_count: 1, total_count: 10 },
        { id: 'f-vip', account_id: 'a1', display_name: '重要客户', full_path: 'VIP', role: 'custom', unread_count: 3, total_count: 8 },
      ],
    });
    const onSearch = jest.fn();
    const onBack = jest.fn();
    const view = await renderInbox(fake, { initialSelection: { accountId: 'a1', folderRole: 'inbox' }, onSearch, onBack });
    await waitFor(() => expect(view.getByTestId('message-row-m1')).toBeTruthy());
    await fireEvent.press(view.getByTestId('inbox-search'));
    expect(onSearch).toHaveBeenCalledWith('a1');
    await fireEvent.press(view.getByTestId('inbox-switch'));
    await waitFor(() => expect(view.getByTestId('account-sheet-folder-f-vip')).toBeTruthy());
    await fireEvent.press(view.getByTestId('account-sheet-folder-f-vip'));
    await waitFor(() => expect(fake.listMessages).toHaveBeenLastCalledWith(expect.objectContaining({ accountId: 'a1', folderRole: 'custom', folderId: 'f-vip' })));
    expect(view.getByText('工作邮箱 · 重要客户')).toBeTruthy();
    await fireEvent.press(view.getByTestId('inbox-back'));
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});
