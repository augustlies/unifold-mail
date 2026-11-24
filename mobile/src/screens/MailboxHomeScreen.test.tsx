jest.mock('lucide-react-native', () => new Proxy({}, { get: () => () => null }));
import 'react-native-gesture-handler/jestSetup';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { GestureHandlerRootView, State } from 'react-native-gesture-handler';
import { fireGestureHandler, getByGestureTestId } from 'react-native-gesture-handler/jest-utils';
import { cacheScopeId } from '../offline/cacheScope';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react-native';
import { AccessibilityInfo } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { Account, UnifoldClient } from '@unifold/shared';
import { t, setMobileLocale } from '../i18n/mobileI18n';
import { ThemeProvider } from '../theme/ThemeProvider';
import { MailboxHomeScreen } from './MailboxHomeScreen';

jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'));

const orderKey = `unifold.mobile.mailbox-order:${cacheScopeId({ serverUrl: '', username: '' })}`;
const ACCOUNT = { id: 'acc-1', email_address: 'alice@example.test', display_name: '工作邮箱' } as Account;
const FOLDERS = [
  { id: 'f-inbox', account_id: 'acc-1', remote_name: 'INBOX', display_name: '收件箱', role: 'inbox', unread_count: 3 },
  { id: 'f-sent', account_id: 'acc-1', remote_name: 'Sent', display_name: '已发送', role: 'sent', unread_count: 0 },
  { id: 'f-custom', account_id: 'acc-1', remote_name: 'Projects', display_name: 'Projects', role: 'custom', unread_count: 1 },
];
function client(accounts = [ACCOUNT]) {
  return {
    listAccounts: jest.fn(async () => ({ accounts })),
    listFolders: jest.fn(async () => ({ folders: FOLDERS })),
    listDrafts: jest.fn(async () => ({ drafts: [{ id: 'd1' }, { id: 'd2' }] })),
  };
}
async function renderHome(extra: Partial<Parameters<typeof MailboxHomeScreen>[0]> = {}) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const appClient = extra.client ?? client() as unknown as UnifoldClient;
  const view = await render(
    <GestureHandlerRootView><SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 24, right: 0, bottom: 24, left: 0 } }}>
      <QueryClientProvider client={queryClient}><ThemeProvider>
        <MailboxHomeScreen client={appClient} {...extra} />
      </ThemeProvider></QueryClientProvider>
    </SafeAreaProvider></GestureHandlerRootView>,
  );
  return { view, appClient, queryClient };
}
beforeEach(async () => { setMobileLocale('zh-CN'); await AsyncStorage.clear(); });
afterEach(() => { cleanup(); setMobileLocale('zh-CN'); });

it('目录含搜索、写信、五个快捷入口与未读/草稿数，回调保持各自范围', async () => {
  const onOpenMailbox = jest.fn(), onSearch = jest.fn(), onOpenOtp = jest.fn(), onCompose = jest.fn(), onOpenDrafts = jest.fn();
  const { view } = await renderHome({ onOpenMailbox, onSearch, onOpenOtp, onCompose, onOpenDrafts });
  await waitFor(() => expect(view.getByTestId('home-count-all')).toHaveTextContent('3'));
  expect(view.getByTestId('home-count-unread')).toHaveTextContent('3');
  expect(view.getByTestId('home-count-drafts')).toHaveTextContent('2');
  expect(view.queryByTestId('inbox-screen')).toBeNull();
  expect(view.queryByTestId('home-quick-approvals')).toBeNull();
  await fireEvent.press(view.getByTestId('home-search-bar')); expect(onSearch).toHaveBeenCalledWith();
  await fireEvent.press(view.getByTestId('home-compose')); expect(onCompose).toHaveBeenCalledTimes(1);
  for (const id of ['all', 'unread', 'starred', 'otp', 'drafts']) await fireEvent.press(view.getByTestId(`home-quick-${id}`));
  expect(onOpenMailbox.mock.calls).toEqual([
    [{ accountId: null, folderRole: 'inbox' }], [{ accountId: null, folderRole: 'inbox', unreadOnly: true }],
    [{ accountId: null, folderRole: 'starred' }],
  ]);
  expect(onOpenOtp).toHaveBeenCalledTimes(1); expect(onOpenDrafts).toHaveBeenCalledTimes(1);
});

it('智能分类只有重要、账单、推广，均打开聚合收件箱', async () => {
  const onOpenMailbox = jest.fn(); const { view } = await renderHome({ onOpenMailbox });
  await view.findByTestId('home-account-row-acc-1');
  expect(view.getAllByTestId(/^(home-account-row-|home-smart-toggle)/).map((node) => node.props.testID))
    .toEqual(['home-account-row-acc-1', 'home-smart-toggle']);
  expect(view.getByTestId('home-smart-toggle').props.accessibilityState.expanded).toBe(false);
  expect(view.queryByRole('button', { name: t('mail.smart.important') })).toBeNull();
  await fireEvent.press(view.getByTestId('home-smart-toggle'));
  expect(view.getByTestId('home-smart-toggle').props.accessibilityState.expanded).toBe(true);
  for (const category of ['important', 'billing', 'promo'] as const) {
    await fireEvent.press(view.getByRole('button', { name: t(`mail.smart.${category}`) }));
    expect(onOpenMailbox).toHaveBeenLastCalledWith({ accountId: null, folderRole: 'inbox', category });
  }
  expect(view.queryByTestId('home-smart-otp')).toBeNull();
  await fireEvent.press(view.getByTestId('home-smart-toggle'));
  expect(view.queryByRole('button', { name: t('mail.smart.important') })).toBeNull();
});

it('单账号默认展开，账号、标准文件夹、自定义文件夹与虚拟星标各传正确范围', async () => {
  const onOpenMailbox = jest.fn(); const { view } = await renderHome({ onOpenMailbox });
  await view.findByTestId('home-folder-acc-1-sent');
  expect(view.getByTestId('home-account-toggle-acc-1').props.accessibilityState.expanded).toBe(true);
  await fireEvent.press(view.getByTestId('home-account-acc-1'));
  expect(onOpenMailbox).toHaveBeenLastCalledWith({ accountId: 'acc-1', folderRole: 'inbox' });
  await fireEvent.press(view.getByTestId('home-folder-acc-1-sent'));
  expect(onOpenMailbox).toHaveBeenLastCalledWith({ accountId: 'acc-1', folderRole: 'sent', folderId: 'f-sent', folderName: '已发送' });
  await fireEvent.press(view.getByTestId('home-folder-f-custom'));
  expect(onOpenMailbox).toHaveBeenLastCalledWith({ accountId: 'acc-1', folderRole: 'custom', folderId: 'f-custom', folderName: 'Projects' });
  await fireEvent.press(view.getByTestId('home-folder-acc-1-starred'));
  expect(onOpenMailbox).toHaveBeenLastCalledWith({ accountId: 'acc-1', folderRole: 'starred' });
  await fireEvent.press(view.getByTestId('home-account-toggle-acc-1'));
  expect(view.queryByTestId('home-folder-acc-1-inbox')).toBeNull();
});

it('多账号默认折叠，独立切换，所有收件箱未读数跨账号相加', async () => {
  const fake = client([ACCOUNT, { ...ACCOUNT, id: 'acc-2' }]);
  const { view } = await renderHome({ client: fake as unknown as UnifoldClient });
  await waitFor(() => expect(view.getByTestId('home-count-all')).toHaveTextContent('6'));
  expect(view.queryByTestId('home-folder-acc-1-inbox')).toBeNull();
  expect(view.queryByTestId('home-folder-acc-2-inbox')).toBeNull();
  await fireEvent.press(view.getByTestId('home-account-toggle-acc-1'));
  expect(view.getByTestId('home-folder-acc-1-inbox')).toBeTruthy();
  expect(view.queryByTestId('home-folder-acc-2-inbox')).toBeNull();
});

it('空邮箱展示提示，顶部和空态添加按钮可用，零计数隐藏', async () => {
  const onAddAccount = jest.fn(); const fake = client([]);
  fake.listDrafts.mockResolvedValue({ drafts: [] });
  const { view } = await renderHome({ client: fake as unknown as UnifoldClient, onAddAccount });
  await view.findByTestId('home-add-account');
  expect(view.getByText('绑定你的第一个邮箱后即可开始收发邮件')).toBeTruthy();
  expect(view.queryByTestId('home-count-all')).toBeNull(); expect(view.queryByTestId('home-count-drafts')).toBeNull();
  await fireEvent.press(view.getByTestId('home-add-account')); await fireEvent.press(view.getByTestId('home-add-account-top'));
  expect(onAddAccount).toHaveBeenCalledTimes(2);
});

it('下拉刷新重拉账号、文件夹与应用草稿', async () => {
  const fake = client(); const { view } = await renderHome({ client: fake as unknown as UnifoldClient });
  await view.findByTestId('home-folder-acc-1-inbox');
  await act(async () => { await view.getByTestId('home-directory').props.refreshControl.props.onRefresh(); });
  await waitFor(() => expect(fake.listAccounts).toHaveBeenCalledTimes(2));
  expect(fake.listFolders).toHaveBeenCalledTimes(2); expect(fake.listDrafts).toHaveBeenCalledTimes(2);
});

it('账号与文件夹错误均能重试，加载时显示状态', async () => {
  const fake = client(); fake.listAccounts.mockRejectedValueOnce(new Error('offline'));
  fake.listFolders.mockRejectedValueOnce(new Error('offline'));
  const { view } = await renderHome({ client: fake as unknown as UnifoldClient });
  await fireEvent.press(await view.findByTestId('home-accounts-retry'));
  await fireEvent.press(await view.findByTestId('home-folders-retry-acc-1'));
  expect(await view.findByTestId('home-folder-acc-1-inbox')).toBeTruthy();
});

it('已挂载目录切换中英文立即更新品牌、搜索与区块标题', async () => {
  const { view } = await renderHome();
  expect(view.getByText('归一')).toBeTruthy();
  await act(async () => { setMobileLocale('en-US'); });
  expect(view.getByText('Unifold')).toBeTruthy();
  expect(view.getByPlaceholderText('Search all mail…', { includeHiddenElements: true })).toBeTruthy();
  expect(view.getByText('Mailboxes & Quick')).toBeTruthy(); expect(view.getByText('My Accounts')).toBeTruthy();
});

it('常用文件夹按固定角色排序，自定义目录在后', async () => {
  const fake = client();
  const roles = ['trash', 'junk', 'archive', 'drafts', 'sent', 'inbox'];
  fake.listFolders.mockResolvedValue({ folders: [FOLDERS[2]!, ...roles.map((role) => ({ ...FOLDERS[0]!, id: `f-${role}`, role }))] });
  const { view } = await renderHome({ client: fake as unknown as UnifoldClient });
  await view.findByTestId('home-folder-acc-1-trash');
  expect(view.getAllByTestId(/^home-folder-/).map((node) => node.props.testID)).toEqual([
    'home-folder-acc-1-inbox', 'home-folder-acc-1-sent', 'home-folder-acc-1-drafts', 'home-folder-acc-1-starred',
    'home-folder-acc-1-archive', 'home-folder-acc-1-junk', 'home-folder-acc-1-trash', 'home-folder-f-custom',
  ]);
});

it('账号加载未完成时显示加载状态', async () => {
  const fake = client();
  let resolveAccounts!: (value: { accounts: Account[] }) => void;
  fake.listAccounts.mockImplementation(() => new Promise((resolve) => { resolveAccounts = resolve; }));
  const { view } = await renderHome({ client: fake as unknown as UnifoldClient });
  expect(view.getByTestId('home-accounts-loading')).toBeTruthy();
  await act(async () => { resolveAccounts({ accounts: [ACCOUNT] }); });
  expect(await view.findByTestId('home-account-acc-1')).toBeTruthy();
});

const SECOND = { ...ACCOUNT, id: 'acc-2', display_name: '第二邮箱' };
const THIRD = { ...ACCOUNT, id: 'acc-3', display_name: '第三邮箱' };
type HomeView = Awaited<ReturnType<typeof renderHome>>['view'];
const orderOf = (view: HomeView) => view.getAllByTestId(/^home-account-row-/).map((node) => node.props.testID);
const rows = (...ids: string[]) => ids.map((id) => `home-account-row-${id}`);

it('长按激活后拖动；取消不保存，放下时保存并恢复顺序', async () => {
  const fake = client([ACCOUNT, SECOND, THIRD]);
  const onOpenMailbox = jest.fn();
  const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});
  const { view } = await renderHome({ client: fake as unknown as UnifoldClient, onOpenMailbox });
  await view.findByTestId('home-account-reorder-acc-1');
  for (const [index, id] of ['acc-1', 'acc-2', 'acc-3'].entries()) {
    await fireEvent(view.getByTestId(`home-account-row-${id}`), 'layout', {
      nativeEvent: { layout: { x: 0, y: index * 60, width: 360, height: 56 } },
    });
  }
  const drag = async (state: typeof State.END | typeof State.CANCELLED) => {
    await act(async () => {
      fireGestureHandler(getByGestureTestId('home-account-pan-acc-1'), [
        { state: State.BEGAN, absoluteY: 300 }, { state: State.ACTIVE, absoluteY: 300 },
        { state: State.ACTIVE, absoluteY: 425 }, { state, absoluteY: 425 },
      ]);
    });
  };
  await drag(State.CANCELLED);
  expect(orderOf(view)).toEqual(rows('acc-1', 'acc-2', 'acc-3'));
  expect(await AsyncStorage.getItem(orderKey)).toBeNull();
  await drag(State.END);
  expect(orderOf(view)).toEqual(rows('acc-2', 'acc-3', 'acc-1'));
  expect(onOpenMailbox).not.toHaveBeenCalled();
  expect(announce.mock.calls).toEqual([['正在调整邮箱顺序'], ['已结束调整邮箱顺序'],
    ['正在调整邮箱顺序'], ['邮箱已移到第 3 位，共 3 个']]);
  announce.mockRestore();
  await waitFor(async () => expect(await AsyncStorage.getItem(orderKey)).toBe('["acc-2","acc-3","acc-1"]'));
  await view.unmount();
  const reopened = await renderHome({ client: fake as unknown as UnifoldClient });
  await waitFor(() => expect(orderOf(reopened.view)).toEqual(rows('acc-2', 'acc-3', 'acc-1')));
});

it('恢复的邮箱顺序合并新增和移除，读屏可移动卡片且快捷入口顺序不变', async () => {
  await AsyncStorage.setItem(orderKey, '["acc-2","deleted","acc-2","acc-1"]');
  const fake = client([ACCOUNT, SECOND, THIRD]);
  const { view } = await renderHome({ client: fake as unknown as UnifoldClient });
  const grip = await view.findByRole('button', { name: '调整 第二邮箱 的顺序' });
  expect(orderOf(view)).toEqual(rows('acc-2', 'acc-1', 'acc-3'));
  expect(grip.props.accessibilityActions).toEqual([{ name: 'moveDown', label: '下移' }]);
  await waitFor(async () => expect(await AsyncStorage.getItem(orderKey)).toBe('["acc-2","acc-1","acc-3"]'));
  await fireEvent(grip, 'accessibilityAction', { nativeEvent: { actionName: 'moveDown' } });
  expect(orderOf(view)).toEqual(rows('acc-1', 'acc-2', 'acc-3'));
  const fourth = { ...ACCOUNT, id: 'acc-4' };
  fake.listAccounts.mockResolvedValue({ accounts: [fourth, THIRD, SECOND] });
  await act(async () => { await view.getByTestId('home-directory').props.refreshControl.props.onRefresh(); });
  await waitFor(() => expect(orderOf(view)).toEqual(rows('acc-2', 'acc-3', 'acc-4')));
  expect(view.getAllByTestId(/^home-quick-/).map((node) => node.props.testID))
    .toEqual(['all', 'unread', 'starred', 'otp', 'drafts'].map((id) => `home-quick-${id}`));
  await waitFor(async () => expect(await AsyncStorage.getItem(orderKey)).toBe('["acc-2","acc-3","acc-4"]'));
});
