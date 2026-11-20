jest.mock('lucide-react-native', () => new Proxy({}, { get: () => () => null }));
jest.mock('../components/SafeEmailWebView', () => ({ SafeEmailWebView: () => null }));

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { Account, MessageSummary, UnifoldClient } from '@unifold/shared';

import { setMobileLocale } from '../i18n/mobileI18n';
import { ThemeProvider } from '../theme/ThemeProvider';
import { MailboxHomeScreen } from './MailboxHomeScreen';

const ACCOUNT = { id: 'acc-1', email_address: 'alice@example.test', display_name: '工作邮箱' } as Account;
const MESSAGE = {
  id: 'm-1', user_id: 'u-1', account_id: 'acc-1', folder_id: 'f-inbox', remote_uid: 1, modseq: 1,
  message_id: '<m-1@example.test>', x_gm_msgid: '', x_gm_thrid: '', thread_id: 'thread-1', in_reply_to: '',
  references_header: '', subject: '本周进展', from_name: '林晓', from_address: 'sender@example.test', to_json: '[]',
  cc_json: '[]', bcc_json: '[]', reply_to_json: '[]', snippet: '项目进度更新', body_fetched: true, is_read: false,
  is_starred: false, is_answered: false, is_draft: false, has_attachments: false, attachment_names: '', size_bytes: 10,
  sent_at: 1, received_at: 1, created_at: 1, updated_at: 1, locations: [], thread_count: 1,
} as MessageSummary;

function client(): UnifoldClient {
  return {
    listAccounts: jest.fn(async () => ({ accounts: [ACCOUNT], total: 1 })),
    listFolders: jest.fn(async () => ({ folders: [
      { id: 'f-inbox', account_id: 'acc-1', remote_name: 'INBOX', display_name: '收件箱', role: 'inbox', unread_count: 3 },
      { id: 'f-sent', account_id: 'acc-1', remote_name: 'Sent', display_name: '已发送', role: 'sent', unread_count: 0 },
    ], total: 2 })),
    listMessages: jest.fn(async () => ({ messages: [MESSAGE], next_cursor: '', total: 1 })),
  } as unknown as UnifoldClient;
}

async function renderHome(extra: Partial<Parameters<typeof MailboxHomeScreen>[0]> = {}) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const appClient = extra.client ?? client();
  const view = await render(
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 24, right: 0, bottom: 24, left: 0 } }}>
      <QueryClientProvider client={queryClient}>
        <ThemeProvider>
          <MailboxHomeScreen client={appClient} {...extra} />
        </ThemeProvider>
      </QueryClientProvider>
    </SafeAreaProvider>,
  );
  return { view, appClient, queryClient };
}

describe('MailboxHomeScreen', () => {
  afterEach(() => {
    cleanup();
    setMobileLocale('zh-CN');
  });

  it('首页首屏就是邮件列表，点行直接进入 ThreadDetail 回调', async () => {
    const onOpenThread = jest.fn();
    const { view } = await renderHome({ onOpenThread });
    await waitFor(() => expect(view.getByText('本周进展')).toBeTruthy());
    await fireEvent.press(view.getByTestId('message-row-m-1'));
    expect(onOpenThread).toHaveBeenCalledWith('thread-1', undefined);
    expect(view.getByTestId('mailbox-home-screen')).toBeTruthy();
  });

  it('快捷入口有验证码且没有待审批入口，范围面板选择账号/文件夹后原地刷新', async () => {
    const onSearch = jest.fn();
    const onOpenOtp = jest.fn();
    const { view, appClient } = await renderHome({ onSearch, onOpenOtp });
    await waitFor(() => expect(view.getByTestId('message-row-m-1')).toBeTruthy());
    expect(view.getByTestId('home-quick-otp')).toBeTruthy();
    expect(view.queryByTestId('inbox-filter-otp')).toBeNull();
    expect(view.queryByTestId('home-quick-approvals')).toBeNull();
    await fireEvent.press(view.getByTestId('home-quick-otp'));
    expect(onOpenOtp).toHaveBeenCalledTimes(1);
    await fireEvent.press(view.getByTestId('inbox-search'));
    expect(onSearch).toHaveBeenLastCalledWith(undefined);

    await fireEvent.press(view.getByTestId('inbox-switch'));
    await fireEvent.press(await view.findByTestId('account-sheet-folder-acc-1-sent'));
    await waitFor(() => expect(appClient.listMessages).toHaveBeenLastCalledWith(expect.objectContaining({ accountId: 'acc-1', folderRole: 'sent', folderId: 'f-sent' })));
    expect(view.getByTestId('mailbox-home-screen')).toBeTruthy();
    await fireEvent.press(view.getByTestId('inbox-search'));
    expect(onSearch).toHaveBeenLastCalledWith('acc-1');
  });

  it('品牌名按当前中英文显示', async () => {
    const { view: zh } = await renderHome();
    await waitFor(() => expect(zh.getByText('归一')).toBeTruthy());
    zh.unmount();
    await setMobileLocale('en-US');
    const { view: en } = await renderHome();
    await waitFor(() => expect(en.getByText('Unifold')).toBeTruthy());
  });
});
