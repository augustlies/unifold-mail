import { act, fireEvent, render, waitFor, within } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import * as Clipboard from 'expo-clipboard';

import type { Account, UnifoldClient } from '@unifold/shared';

import { SnackbarHost, clearSnackbars } from '../components/SnackbarHost';
import { formatDateTime } from '../i18n/formatDateTime';
import { setMobileLocale } from '../i18n/mobileI18n';
import { m3Light, m3Dark } from '../theme/m3Tokens';
import { ThemeContext, type ThemeContextValue } from '../theme/ThemeProvider';
import { light } from '../theme/tokens';
import { AccountsView } from './AccountsView';

jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);
// 状态栏是原生模块：换成带 testID 的空 View，只断言「面板打开时把图标切成浅色」，不碰真机。
jest.mock('expo-status-bar', () => {
  const react = jest.requireActual<typeof import('react')>('react');
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  return { StatusBar: ({ style }: { style?: string }) => react.createElement(View, { testID: 'status-bar', accessibilityValue: { text: style } }) };
});
// lucide 只发 ESM，jest 默认不转 node_modules；图标不参与断言，全部替换成空组件。
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(async () => true) }));
jest.mock('lucide-react-native', () => ({
  Copy: () => null,
  KeyRound: () => null,
  MailPlus: () => null,
  Pencil: () => null,
  Plus: () => null,
  RefreshCw: () => null,
  ShieldAlert: () => null,
  Trash2: () => null,
  X: () => null,
}));

setMobileLocale('zh-CN');

const theme: ThemeContextValue = { mode: 'light', scheme: 'light', colors: light, m3Colors: m3Light, reduceMotion: false, setMode: () => {} };
const DAY_MS = 24 * 60 * 60 * 1000;

function makeAccount(overrides: Partial<Account> = {}): Account {
  return {
    id: 'a1', user_id: 'u1', email_address: 'ada@163.com', display_name: '工作邮箱', color: '#4F46E5', provider_code: 'netease',
    auth_type: 'password', imap_host: 'imap.163.com', imap_port: 993, imap_security: 'tls', imap_username: 'ada@163.com',
    send_imap_id: true, receive_only: false, smtp_host: 'smtp.163.com', smtp_port: 465, smtp_security: 'tls',
    smtp_username: 'ada@163.com', key_version: 1, sync_days: 30, sync_enabled: true, status: 'active', last_error: '',
    last_synced_at: Date.now() - 6 * 60_000, created_at: Date.now() - 40 * DAY_MS, updated_at: Date.now(), ...overrides,
  };
}

interface FakeClient {
  client: UnifoldClient;
  listAccounts: jest.Mock;
  updateAccount: jest.Mock;
  syncAccount: jest.Mock;
  deleteAccount: jest.Mock;
}

function fakeClient(rows: Account[], failList = false): FakeClient {
  const listAccounts = jest.fn(async () => {
    if (failList) throw new Error('boom');
    return { accounts: rows, total: rows.length };
  });
  const updateAccount = jest.fn(async (id: string, patch: Record<string, unknown>) => makeAccount({ id, ...patch } as Partial<Account>));
  const syncAccount = jest.fn(async () => ({ started: true }));
  const deleteAccount = jest.fn(async () => ({ deleted: true }));
  const client = { listAccounts, updateAccount, syncAccount, deleteAccount } as unknown as UnifoldClient;
  return { client, listAccounts, updateAccount, syncAccount, deleteAccount };
}

async function renderView(fake: FakeClient, onAddAccount = jest.fn()) {
  // mutations.gcTime=0：否则 useMutation 会在缓存里挂 5 分钟定时器，jest 进程退不出去。
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { gcTime: 0 } } });
  const view = await render(
    <ThemeContext.Provider value={theme}>
      <QueryClientProvider client={queryClient}>
        <AccountsView client={fake.client} onAddAccount={onAddAccount} />
        <SnackbarHost />
      </QueryClientProvider>
    </ThemeContext.Provider>,
  );
  return { view, onAddAccount };
}

/** 打开某个邮箱的编辑面板。 */
async function openEdit(view: Awaited<ReturnType<typeof render>>, id = 'a1') {
  await fireEvent.press(view.getByTestId(`account-edit-${id}`));
  await waitFor(() => expect(view.getByTestId('account-edit-sheet')).toBeTruthy());
}

beforeEach(() => clearSnackbars());
afterEach(() => jest.restoreAllMocks());

describe('AccountsView 列表', () => {
  it('每张卡展示等宽邮箱、状态徽章、收信服务器与同步范围', async () => {
    const fake = fakeClient([
      makeAccount(),
      makeAccount({ id: 'a2', email_address: 'ada@outlook.example', display_name: '订阅', provider_code: 'outlook', status: 'syncing', sync_days: 0, last_synced_at: 0 }),
    ]);
    const { view } = await renderView(fake);

    await waitFor(() => expect(view.getByTestId('account-card-a1')).toBeTruthy());
    expect(fake.listAccounts).toHaveBeenCalledTimes(1);
    expect(within(view.getByTestId('account-card-a1')).getByText('ada@163.com')).toBeTruthy();
    expect(within(view.getByTestId('account-status-a1')).getByText('正常')).toBeTruthy();
    expect(within(view.getByTestId('account-status-a2')).getByText('同步中')).toBeTruthy();
    expect(within(view.getByTestId('account-card-a1')).getByText('imap.163.com:993')).toBeTruthy();
    expect(within(view.getByTestId('account-card-a1')).getByText('最近 30 天')).toBeTruthy();
    expect(within(view.getByTestId('account-card-a2')).getByText('全部邮件')).toBeTruthy();
    expect(within(view.getByTestId('account-card-a2')).getByText('还没有同步过')).toBeTruthy();
  });

  it('复制地址会写入完整的原始地址并显示成功提示', async () => {
    const email = 'team-engineering-all-hands@example.test';
    const { view } = await renderView(fakeClient([makeAccount({ email_address: email })]));

    await fireEvent.press(await view.findByRole('button', { name: '复制地址' }));

    expect(Clipboard.setStringAsync).toHaveBeenLastCalledWith(email);
    expect(await view.findByText('邮箱地址已复制')).toBeTruthy();
  });

  it('系统剪贴板写入失败时显示可重试的提示', async () => {
    const copy = jest.mocked(Clipboard.setStringAsync);
    copy.mockResolvedValueOnce(false).mockRejectedValueOnce(new Error('clipboard unavailable'));
    const { view } = await renderView(fakeClient([makeAccount()]));
    const copyButton = await view.findByRole('button', { name: '复制地址' });

    await fireEvent.press(copyButton);
    expect(await view.findByText('无法复制邮箱地址，请重试。')).toBeTruthy();
    await act(() => clearSnackbars());
    await fireEvent.press(copyButton);
    expect(await view.findByText('无法复制邮箱地址，请重试。')).toBeTruthy();
  });

  it('「上次同步」只显示时间，不再重复标签', async () => {
    const syncedAt = Date.UTC(2025, 4, 6, 8, 30);
    const fake = fakeClient([makeAccount({ last_synced_at: syncedAt })]);
    const { view } = await renderView(fake);

    await waitFor(() => expect(view.getByTestId('account-card-a1')).toBeTruthy());
    const card = within(view.getByTestId('account-card-a1'));
    expect(card.getByText(formatDateTime(syncedAt))).toBeTruthy();
    expect(card.queryByText(/上次同步.*上次同步/)).toBeNull();
  });

  it('授权失效的卡换成赭红提示条并给「重新授权」入口', async () => {
    const fake = fakeClient([makeAccount({ status: 'auth_error', last_error: 'AUTH_FAILED_NEED_APP_PASSWORD' })]);
    const { view } = await renderView(fake);

    await waitFor(() => expect(view.getByTestId('account-card-a1')).toBeTruthy());
    expect(within(view.getByTestId('account-card-a1')).getByText('授权已失效，更新授权码后即可继续同步。')).toBeTruthy();
    expect(view.getByTestId('account-reauth-a1')).toBeTruthy();
  });

  it('空列表给出「添加第一个邮箱」，点它回到添加入口', async () => {
    const fake = fakeClient([]);
    const { view, onAddAccount } = await renderView(fake);

    await waitFor(() => expect(view.getByTestId('accounts-add-empty')).toBeTruthy());
    await fireEvent.press(view.getByTestId('accounts-add-empty'));
    expect(onAddAccount).toHaveBeenCalledTimes(1);
  });

  it('加载失败显示错误态与重试按钮，重试再拉一次', async () => {
    const fake = fakeClient([], true);
    const { view } = await renderView(fake);

    await waitFor(() => expect(view.getByTestId('accounts-retry')).toBeTruthy());
    await fireEvent.press(view.getByTestId('accounts-retry'));
    await waitFor(() => expect(fake.listAccounts).toHaveBeenCalledTimes(2));
  });
});

describe('AccountsView 编辑面板', () => {
  it('改显示名称与同步天数后保存，patch 不带授权码', async () => {
    const fake = fakeClient([makeAccount()]);
    const { view } = await renderView(fake);
    await waitFor(() => expect(view.getByTestId('account-card-a1')).toBeTruthy());
    await openEdit(view);

    await fireEvent.changeText(view.getByTestId('account-edit-name'), '主邮箱');
    await fireEvent.press(view.getByTestId('account-sync-days-90'));
    await fireEvent.press(view.getByTestId('account-edit-save'));

    await waitFor(() => expect(fake.updateAccount).toHaveBeenCalledTimes(1));
    const [id, patch] = fake.updateAccount.mock.calls[0]!;
    expect(id).toBe('a1');
    expect(patch.display_name).toBe('主邮箱');
    expect(patch.sync_days).toBe(90);
    expect(patch.credential).toBeUndefined();
    await waitFor(() => expect(view.queryByTestId('account-edit-sheet')).toBeNull());
  });

  it('填了授权码才把 credential 带进 patch', async () => {
    const fake = fakeClient([makeAccount({ status: 'auth_error' })]);
    const { view } = await renderView(fake);
    await waitFor(() => expect(view.getByTestId('account-card-a1')).toBeTruthy());
    await fireEvent.press(view.getByTestId('account-reauth-a1'));
    await waitFor(() => expect(view.getByTestId('account-edit-credential')).toBeTruthy());

    await fireEvent.changeText(view.getByTestId('account-edit-credential'), 'app-password-123');
    await fireEvent.press(view.getByTestId('account-edit-save'));

    await waitFor(() => expect(fake.updateAccount).toHaveBeenCalledTimes(1));
    expect(fake.updateAccount.mock.calls[0]![1].credential).toBe('app-password-123');
  });

  it('两个开关是与搜索页一致的整行 switch 控件，点整行即可切换', async () => {
    const fake = fakeClient([makeAccount()]);
    const { view } = await renderView(fake);
    await waitFor(() => expect(view.getByTestId('account-card-a1')).toBeTruthy());
    await openEdit(view);

    const receiveOnly = view.getByTestId('account-edit-receive-only');
    expect(receiveOnly.props.accessibilityRole).toBe('switch');
    expect(receiveOnly.props.accessibilityState).toEqual({ checked: false });
    // 内层 Switch 只负责画，不接收触控，读屏只念一个控件。
    expect(view.getByTestId('account-edit-receive-only-switch').props.accessible).toBe(false);

    await fireEvent.press(receiveOnly);
    expect(view.getByTestId('account-edit-receive-only').props.accessibilityState).toEqual({ checked: true });

    const syncEnabled = view.getByTestId('account-edit-sync-enabled');
    expect(syncEnabled.props.accessibilityState).toEqual({ checked: true });
    await fireEvent.press(syncEnabled);
    expect(view.getByTestId('account-edit-sync-enabled').props.accessibilityState).toEqual({ checked: false });

    // 开关状态会进保存的 patch。
    await fireEvent.press(view.getByTestId('account-edit-save'));
    await waitFor(() => expect(fake.updateAccount).toHaveBeenCalledTimes(1));
    expect(fake.updateAccount.mock.calls[0]![1]).toMatchObject({ receive_only: true, sync_enabled: false });
  });

  it('编辑面板压到状态栏上时把状态栏图标切成浅色，关掉后不再强制', async () => {
    const fake = fakeClient([makeAccount()]);
    const { view } = await renderView(fake);
    await waitFor(() => expect(view.getByTestId('account-card-a1')).toBeTruthy());
    expect(view.queryByTestId('status-bar')).toBeNull();

    await openEdit(view);
    expect(view.getByTestId('status-bar').props.accessibilityValue.text).toBe('light');

    await fireEvent.press(view.getByTestId('account-edit-close'));
    await waitFor(() => expect(view.queryByTestId('account-edit-sheet')).toBeNull());
    expect(view.queryByTestId('status-bar')).toBeNull();
  });

  it('「立即同步」调 syncAccount 并提示', async () => {
    const fake = fakeClient([makeAccount()]);
    const { view } = await renderView(fake);
    await waitFor(() => expect(view.getByTestId('account-card-a1')).toBeTruthy());
    await openEdit(view);

    await fireEvent.press(view.getByTestId('account-edit-sync'));
    await waitFor(() => expect(fake.syncAccount).toHaveBeenCalledWith('a1'));
    await waitFor(() => expect(view.getByText('已开始同步 ada@163.com')).toBeTruthy());
  });

  it('「移除邮箱」要二次确认，取消不发请求、确认后调 deleteAccount', async () => {
    const fake = fakeClient([makeAccount()]);
    const { view } = await renderView(fake);
    await waitFor(() => expect(view.getByTestId('account-card-a1')).toBeTruthy());
    await openEdit(view);

    await fireEvent.press(view.getByTestId('account-edit-remove'));
    await waitFor(() => expect(view.getByTestId('account-remove-dialog')).toBeTruthy());
    await fireEvent.press(view.getByTestId('account-remove-cancel'));
    expect(fake.deleteAccount).not.toHaveBeenCalled();

    await fireEvent.press(view.getByTestId('account-edit-remove'));
    await waitFor(() => expect(view.getByTestId('account-remove-confirm')).toBeTruthy());
    await act(async () => { await fireEvent.press(view.getByTestId('account-remove-confirm')); });
    await waitFor(() => expect(fake.deleteAccount).toHaveBeenCalledWith('a1'));
  });
});
