jest.mock('lucide-react-native', () => new Proxy({}, { get: () => () => null }));

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react-native';
import { BackHandler } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { Account, Folder, UnifoldClient } from '@unifold/shared';

import { ThemeProvider } from '../theme/ThemeProvider';
import { MailboxHomeScreen } from './MailboxHomeScreen';

const INITIAL_METRICS = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 24, left: 0, right: 0, bottom: 24 },
};

const ACCOUNTS = [
  {
    id: 'acc-1',
    email_address: 'alice@example.com',
    display_name: '工作邮箱',
    provider_code: 'imap',
    color: '#1B3B8B',
  },
  {
    id: 'acc-2',
    email_address: 'bob@gmail.com',
    display_name: '个人 Gmail',
    provider_code: 'gmail',
    color: '#356647',
  },
] as unknown as Account[];

const FOLDERS_BY_ACCOUNT = {
  'acc-1': [
    { id: 'f-1', account_id: 'acc-1', remote_name: 'INBOX', display_name: '收件箱', role: 'inbox', unread_count: 5, total_count: 20, sync_enabled: true },
    { id: 'f-2', account_id: 'acc-1', remote_name: 'Projects/Alpha', display_name: 'Alpha 项目', role: 'custom', unread_count: 2, total_count: 8, sync_enabled: true },
  ],
  'acc-2': [
    { id: 'f-3', account_id: 'acc-2', remote_name: 'INBOX', display_name: '收件箱', role: 'inbox', unread_count: 12, total_count: 50, sync_enabled: true },
    { id: 'f-4', account_id: 'acc-2', remote_name: 'Sent', display_name: '已发送', role: 'sent', unread_count: 0, total_count: 10, sync_enabled: true },
  ],
} as unknown as Record<string, Folder[]>;

function makeClient(overrides?: Partial<UnifoldClient>): UnifoldClient {
  return {
    listAccounts: jest.fn(async () => ({ accounts: ACCOUNTS, total: ACCOUNTS.length })),
    listFolders: jest.fn(async (accountId: string) => ({ folders: FOLDERS_BY_ACCOUNT[accountId] ?? [] })),
    ...overrides,
  } as unknown as UnifoldClient;
}

let activeQc: QueryClient | null = null;

function renderHome(props: Partial<Parameters<typeof MailboxHomeScreen>[0]> = {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  activeQc = qc;
  const onOpenInbox = props.onOpenInbox ?? jest.fn();
  const onOpenApprovals = props.onOpenApprovals ?? jest.fn();
  return render(
    <SafeAreaProvider initialMetrics={INITIAL_METRICS}>
      <QueryClientProvider client={qc}>
        <ThemeProvider>
          <MailboxHomeScreen
            client={props.client !== undefined ? props.client : makeClient()}
            onOpenInbox={onOpenInbox}
            onOpenApprovals={onOpenApprovals}
            onSearch={props.onSearch}
            onAddAccount={props.onAddAccount}
          />
        </ThemeProvider>
      </QueryClientProvider>
    </SafeAreaProvider>,
  );
}

describe('MailboxHomeScreen', () => {
  afterEach(() => {
    cleanup();
    activeQc?.clear();
    activeQc = null;
  });
  it('首页无折叠：每账号一行显示名称与总未读，紧随常用文件夹平铺', async () => {
    const onOpenInbox = jest.fn();
    const screen = await renderHome({ onOpenInbox });
    expect(await screen.findByText('工作邮箱')).toBeTruthy();
    expect(await screen.findByText('个人 Gmail')).toBeTruthy();
    expect(await screen.findByTestId('home-account-unread-acc-1')).toHaveTextContent('7');
    expect(await screen.findByTestId('home-account-unread-acc-2')).toHaveTextContent('12');
    expect(screen.queryByTestId('home-account-toggle-acc-1')).toBeNull();
    expect(screen.queryByText('Alpha 项目')).toBeNull();

    await fireEvent.press(screen.getByTestId('home-common-folder-sent'));
    expect(onOpenInbox).toHaveBeenCalledWith({ accountId: null, folderRole: 'sent' });
  });

  it('点账号进入二级账号文件夹页（账号隔离），点文件夹进三级列表，点返回回到首页', async () => {
    const onOpenInbox = jest.fn();
    const screen = await renderHome({ onOpenInbox });

    await fireEvent.press(await screen.findByTestId('home-account-open-acc-1'));
    expect(await screen.findByTestId('account-folders-screen-acc-1')).toBeTruthy();
    expect(await screen.findByText('Alpha 项目')).toBeTruthy();
    expect(await screen.findByTestId('home-folder-unread-acc-1-f-1')).toHaveTextContent('5');
    expect(await screen.findByTestId('home-folder-unread-acc-1-f-2')).toHaveTextContent('2');
    expect(screen.queryByTestId('home-folder-acc-2-f-3')).toBeNull();

    await fireEvent.press(await screen.findByTestId('home-folder-acc-1-f-2'));
    expect(onOpenInbox).toHaveBeenCalledWith({
      accountId: 'acc-1',
      folderRole: 'custom',
      folderId: 'f-2',
      folderName: 'Alpha 项目',
    });

    await fireEvent.press(screen.getByTestId('home-account-back'));
    expect(await screen.findByTestId('mailbox-home-screen')).toBeTruthy();
  });

  it('聚合快捷入口参数正确：所有收件箱、未读、星标、待审批', async () => {
    const onOpenInbox = jest.fn();
    const onOpenApprovals = jest.fn();
    const screen = await renderHome({ onOpenInbox, onOpenApprovals });

    await fireEvent.press(screen.getByTestId('home-quick-all'));
    expect(onOpenInbox).toHaveBeenCalledWith({ accountId: null, folderRole: 'inbox' });

    await fireEvent.press(screen.getByTestId('home-quick-unread'));
    expect(onOpenInbox).toHaveBeenCalledWith({ accountId: null, folderRole: 'inbox', unreadOnly: true });

    await fireEvent.press(screen.getByTestId('home-quick-starred'));
    expect(onOpenInbox).toHaveBeenCalledWith({ accountId: null, folderRole: 'starred' });

    await fireEvent.press(screen.getByTestId('home-quick-approvals'));
    expect(onOpenApprovals).toHaveBeenCalledTimes(1);
  });

  it('无账号状态显示引导与添加按钮', async () => {
    const onAddAccount = jest.fn();
    const client = makeClient({ listAccounts: jest.fn(async () => ({ accounts: [], total: 0 })) });
    const screen = await renderHome({ client, onAddAccount });

    expect(await screen.findByTestId('home-empty')).toBeTruthy();
    await fireEvent.press(await screen.findByTestId('home-add-account'));
    expect(onAddAccount).toHaveBeenCalledTimes(1);
  });

  it('账号列表加载失败时可点击重试', async () => {
    const listAccounts = jest
      .fn()
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce({ accounts: ACCOUNTS, total: ACCOUNTS.length });
    const client = makeClient({ listAccounts });
    const screen = await renderHome({ client });

    expect(await screen.findByTestId('home-empty')).toBeTruthy();
    await fireEvent.press(await screen.findByText(/Retry|重试/));
    expect(await screen.findByText('工作邮箱')).toBeTruthy();
  });

  describe('系统返回键', () => {
    const handlers: Array<() => boolean> = [];

    beforeEach(() => {
      handlers.length = 0;
      jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, handler) => {
        handlers.push(handler as () => boolean);
        return { remove: jest.fn() } as unknown as ReturnType<typeof BackHandler.addEventListener>;
      });
    });

    afterEach(() => {
      jest.restoreAllMocks();
    });

    it('账号二级文件夹页按系统返回回到首页，并吃掉这次返回', async () => {
      const screen = await renderHome();
      await fireEvent.press(await screen.findByTestId('home-account-open-acc-1'));
      expect(await screen.findByTestId('account-folders-screen-acc-1')).toBeTruthy();
      expect(handlers).toHaveLength(1);

      expect(handlers[0]?.()).toBe(true);
      await waitFor(() => expect(screen.getByTestId('mailbox-home-screen')).toBeTruthy());
      expect(screen.queryByTestId('account-folders-screen-acc-1')).toBeNull();
    });

    it('首页根页不拦截系统返回（交给系统退出 / 预测性返回）', async () => {
      const screen = await renderHome();
      expect(await screen.findByTestId('mailbox-home-screen')).toBeTruthy();
      await waitFor(() => expect(handlers).toHaveLength(0));
    });
  });
});
