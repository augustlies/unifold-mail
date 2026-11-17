import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BackHandler, Linking } from 'react-native';
import * as WebBrowser from 'expo-web-browser';

import type { Account, DiscoveryConfig, ProbeResult, UnifoldClient } from '@unifold/shared';

import { SnackbarHost, clearSnackbars } from '../components/SnackbarHost';
import { setMobileLocale } from '../i18n/mobileI18n';
import { ThemeContext, type ThemeContextValue } from '../theme/ThemeProvider';
import { light } from '../theme/tokens';
import { AddAccountScreen } from './AddAccountScreen';

jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);
// lucide 只发 ESM，jest 默认不转 node_modules；图标不参与断言，全部替换成空组件。
jest.mock('lucide-react-native', () => ({
  ChevronLeft: () => null,
  ShieldAlert: () => null,
  ShieldCheck: () => null,
  X: () => null,
}));
// Custom Tabs 是原生模块：只断言「用什么地址打开」，绝不打真实浏览器。
jest.mock('expo-web-browser', () => ({ openAuthSessionAsync: jest.fn() }));

setMobileLocale('zh-CN');

const theme: ThemeContextValue = { mode: 'light', scheme: 'light', colors: light, reduceMotion: false, setMode: () => {} };
const EMAIL = 'ada@163.com';

function makeDiscovery(overrides: Partial<DiscoveryConfig> = {}): DiscoveryConfig {
  return {
    email_address: EMAIL,
    domain: '163.com',
    provider_code: 'netease',
    source: 'builtin',
    imap: { host: 'imap.163.com', port: 993, security: 'tls', username: EMAIL },
    smtp: { host: 'smtp.163.com', port: 465, security: 'tls', username: EMAIL },
    send_imap_id: true,
    guide: {
      title_zh: '网易邮箱授权码',
      steps_zh: ['登录网页版邮箱', '打开设置 → POP3/SMTP/IMAP', '开启服务并生成授权码'],
      title_en: 'NetEase app password',
      steps_en: ['Sign in to webmail', 'Open settings', 'Enable IMAP and create a code'],
    },
    ...overrides,
  };
}

function makeAccount(overrides: Partial<Account> = {}): Account {
  return {
    id: 'a1', user_id: 'u1', email_address: EMAIL, display_name: EMAIL, color: '#2E2963', provider_code: 'netease',
    auth_type: 'password', imap_host: 'imap.163.com', imap_port: 993, imap_security: 'tls', imap_username: EMAIL,
    send_imap_id: true, receive_only: false, smtp_host: 'smtp.163.com', smtp_port: 465, smtp_security: 'tls',
    smtp_username: EMAIL, key_version: 1, sync_days: 30, sync_enabled: true, status: 'active', last_error: '',
    last_synced_at: 0, created_at: 1, updated_at: 1, ...overrides,
  };
}

function makeProbe(overrides: Partial<ProbeResult> = {}): ProbeResult {
  return { ok: true, imap_ok: true, smtp_ok: true, send_imap_id: true, detail: '', ...overrides };
}

interface FakeClient {
  client: UnifoldClient;
  autodiscover: jest.Mock;
  listOAuth2Providers: jest.Mock;
  startOAuth2Authorize: jest.Mock;
  testConnection: jest.Mock;
  createAccount: jest.Mock;
  listAccounts: jest.Mock;
}

function fakeClient(options: { providers?: ('google' | 'microsoft')[]; accounts?: Account[] } = {}): FakeClient {
  const autodiscover = jest.fn(async () => makeDiscovery());
  const listOAuth2Providers = jest.fn(async () => ({ providers: options.providers ?? [] }));
  const startOAuth2Authorize = jest.fn(async () => ({ authorize_url: 'https://accounts.example.test/authorize?state=s1' }));
  const testConnection = jest.fn(async () => makeProbe());
  const createAccount = jest.fn(async () => makeAccount());
  const listAccounts = jest.fn(async () => ({ accounts: options.accounts ?? [], total: (options.accounts ?? []).length }));
  const client = { autodiscover, listOAuth2Providers, startOAuth2Authorize, testConnection, createAccount, listAccounts } as unknown as UnifoldClient;
  return { client, autodiscover, listOAuth2Providers, startOAuth2Authorize, testConnection, createAccount, listAccounts };
}

type View = Awaited<ReturnType<typeof render>>;
type BackHandlerFn = () => boolean;

let backHandlers: BackHandlerFn[] = [];
let urlHandlers: ((event: { url: string }) => void)[] = [];

async function renderWizard(fake: FakeClient) {
  const goBack = jest.fn();
  // mutations.gcTime=0：否则 useMutation 会在缓存里挂 5 分钟定时器，jest 进程退不出去。
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { gcTime: 0 } } });
  const view = await render(
    <ThemeContext.Provider value={theme}>
      <QueryClientProvider client={queryClient}>
        <AddAccountScreen client={fake.client} navigation={{ goBack }} />
        <SnackbarHost />
      </QueryClientProvider>
    </ThemeContext.Provider>,
  );
  return { view, goBack };
}

/** 走到第 2 步（自动发现已填充）。 */
async function goToStep2(view: View, fake: FakeClient) {
  await fireEvent.changeText(view.getByTestId('add-account-email'), EMAIL);
  await fireEvent.press(view.getByTestId('add-account-next'));
  await waitFor(() => expect(view.getByTestId('add-account-imap-host')).toBeTruthy());
  expect(fake.autodiscover).toHaveBeenCalledWith(EMAIL);
}

/** 走到第 3 步（服务器已确认）。 */
async function goToStep3(view: View, fake: FakeClient) {
  await goToStep2(view, fake);
  await fireEvent.press(view.getByTestId('add-account-next'));
  await waitFor(() => expect(view.getByTestId('add-account-credential')).toBeTruthy());
}

/** 触发最近一次注册的系统返回键处理函数（包在 act 里，避免状态更新落在渲染外）。 */
async function pressSystemBack(): Promise<boolean> {
  const handler = backHandlers[backHandlers.length - 1];
  if (!handler) return false;
  let handled = false;
  await act(async () => { handled = handler(); });
  return handled;
}

beforeEach(() => {
  clearSnackbars();
  backHandlers = [];
  urlHandlers = [];
  jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, handler) => {
    backHandlers.push(handler as BackHandlerFn);
    return { remove: () => { backHandlers = backHandlers.filter((item) => item !== handler); } } as never;
  });
  jest.spyOn(Linking, 'addEventListener').mockImplementation((_type, handler) => {
    urlHandlers.push(handler as (event: { url: string }) => void);
    return { remove: () => { urlHandlers = urlHandlers.filter((item) => item !== handler); } } as never;
  });
  (WebBrowser.openAuthSessionAsync as jest.Mock).mockReset();
});

afterEach(() => jest.restoreAllMocks());

describe('AddAccountScreen 第 1 步：三级自动发现', () => {
  it('填邮箱 → 自动发现把 IMAP/SMTP 主机、端口、加密方式与识别来源填进第 2 步', async () => {
    const fake = fakeClient();
    const { view } = await renderWizard(fake);
    await goToStep2(view, fake);

    expect(view.getByTestId('add-account-imap-host').props.value).toBe('imap.163.com');
    expect(view.getByTestId('add-account-imap-port').props.value).toBe('993');
    expect(view.getByTestId('add-account-smtp-host').props.value).toBe('smtp.163.com');
    expect(view.getByTestId('add-account-smtp-port').props.value).toBe('465');
    expect(view.getByText(/内置服务商库/)).toBeTruthy();
  });

  it('空邮箱不发请求，直接提示先填地址', async () => {
    const fake = fakeClient();
    const { view } = await renderWizard(fake);
    await fireEvent.press(view.getByTestId('add-account-next'));

    await waitFor(() => expect(view.getByText('请先填写邮箱地址。')).toBeTruthy());
    expect(fake.autodiscover).not.toHaveBeenCalled();
  });

  it('打开「只收不发」后 SMTP 整块置灰不可编辑', async () => {
    const fake = fakeClient();
    const { view } = await renderWizard(fake);
    await goToStep2(view, fake);

    await fireEvent(view.getByTestId('add-account-receive-only'), 'valueChange', true);
    await waitFor(() => expect(view.getByTestId('add-account-smtp-host').props.editable).toBe(false));
    expect(view.getByTestId('add-account-imap-host').props.editable).toBe(true);
  });
});

describe('AddAccountScreen OAuth2 浏览器授权', () => {
  it('点一键授权 → 用 Custom Tabs 打开服务商地址，成功后回查列表并退出向导', async () => {
    const fake = fakeClient({ providers: ['google'], accounts: [makeAccount({ email_address: 'ada@gmail.com' })] });
    (WebBrowser.openAuthSessionAsync as jest.Mock).mockResolvedValue({ type: 'success', url: 'unifold://oauth2/callback?oauth2=success' });
    const { view, goBack } = await renderWizard(fake);

    await waitFor(() => expect(view.getByTestId('oauth-google')).toBeTruthy());
    await fireEvent.changeText(view.getByTestId('add-account-email'), 'ada@gmail.com');
    await fireEvent.press(view.getByTestId('oauth-google'));

    await waitFor(() => expect(fake.startOAuth2Authorize).toHaveBeenCalledWith({ provider: 'google', email_address: 'ada@gmail.com' }));
    expect(WebBrowser.openAuthSessionAsync).toHaveBeenCalledWith('https://accounts.example.test/authorize?state=s1', 'unifold://oauth2/callback');
    await waitFor(() => expect(fake.listAccounts).toHaveBeenCalled());
    await waitFor(() => expect(goBack).toHaveBeenCalled());
  });

  it('服务端没启用 OAuth2 时不显示一键授权按钮', async () => {
    const { view } = await renderWizard(fakeClient({ providers: [] }));
    await waitFor(() => expect(view.getByTestId('add-account-email')).toBeTruthy());
    expect(view.queryByTestId('oauth-google')).toBeNull();
    expect(view.queryByTestId('oauth-microsoft')).toBeNull();
  });

  it('授权回调带回 errorState → 提示链接过期，不退出向导', async () => {
    const fake = fakeClient({ providers: ['microsoft'], accounts: [] });
    (WebBrowser.openAuthSessionAsync as jest.Mock).mockResolvedValue({ type: 'success', url: 'unifold://oauth2/callback?oauth2=errorState' });
    const { view, goBack } = await renderWizard(fake);

    await waitFor(() => expect(view.getByTestId('oauth-microsoft')).toBeTruthy());
    await fireEvent.changeText(view.getByTestId('add-account-email'), 'ada@outlook.com');
    await fireEvent.press(view.getByTestId('oauth-microsoft'));

    await waitFor(() => expect(view.getByText('授权链接已过期，请重新发起')).toBeTruthy());
    expect(goBack).not.toHaveBeenCalled();
  });

  it('深链 unifold://oauth2/callback 事件同样触发对账并刷新', async () => {
    const fake = fakeClient({ accounts: [makeAccount()] });
    const { view, goBack } = await renderWizard(fake);
    await fireEvent.changeText(view.getByTestId('add-account-email'), EMAIL);

    await waitFor(() => expect(urlHandlers.length).toBeGreaterThan(0));
    await act(async () => { urlHandlers[urlHandlers.length - 1]!({ url: 'unifold://oauth2/callback?oauth2=success' }); });

    await waitFor(() => expect(fake.listAccounts).toHaveBeenCalled());
    await waitFor(() => expect(goBack).toHaveBeenCalled());
    expect(view.getByTestId('add-account-screen')).toBeTruthy();
  });
});

describe('AddAccountScreen 第 3 步：连通测试与保存', () => {
  it('测试连接提交服务器与授权码，成功后可保存并加密入库', async () => {
    const fake = fakeClient();
    const { view, goBack } = await renderWizard(fake);
    await goToStep3(view, fake);

    await fireEvent.changeText(view.getByTestId('add-account-credential'), 'app-password-123');
    await fireEvent.press(view.getByTestId('add-account-test'));

    await waitFor(() => expect(fake.testConnection).toHaveBeenCalledTimes(1));
    const probePayload = fake.testConnection.mock.calls[0]![0];
    expect(probePayload.email_address).toBe(EMAIL);
    expect(probePayload.credential).toBe('app-password-123');
    expect(probePayload.imap).toEqual({ host: 'imap.163.com', port: 993, security: 'tls', username: EMAIL });
    await waitFor(() => expect(view.getByTestId('add-account-probe')).toBeTruthy());
    expect(view.getByText('连接成功，可以保存了。')).toBeTruthy();

    await fireEvent.press(view.getByTestId('add-account-save'));
    await waitFor(() => expect(fake.createAccount).toHaveBeenCalledTimes(1));
    const createPayload = fake.createAccount.mock.calls[0]![0];
    expect(createPayload.sync_days).toBe(30);
    expect(createPayload.display_name).toBe(EMAIL);
    expect(createPayload.credential).toBe('app-password-123');
    await waitFor(() => expect(goBack).toHaveBeenCalled());
  });

  it('只收不发时保存不带 SMTP，且提交 receive_only', async () => {
    const fake = fakeClient();
    const { view } = await renderWizard(fake);
    await goToStep2(view, fake);
    await fireEvent(view.getByTestId('add-account-receive-only'), 'valueChange', true);
    await fireEvent.press(view.getByTestId('add-account-next'));
    await waitFor(() => expect(view.getByTestId('add-account-credential')).toBeTruthy());

    await fireEvent.changeText(view.getByTestId('add-account-credential'), 'app-password-123');
    await fireEvent.press(view.getByTestId('add-account-save'));

    await waitFor(() => expect(fake.createAccount).toHaveBeenCalledTimes(1));
    const payload = fake.createAccount.mock.calls[0]![0];
    expect(payload.receive_only).toBe(true);
    expect(payload.smtp).toBeUndefined();
  });

  it('未填授权码时测试与保存都禁用，不会发请求', async () => {
    const fake = fakeClient();
    const { view } = await renderWizard(fake);
    await goToStep3(view, fake);

    await fireEvent.press(view.getByTestId('add-account-test'));
    await fireEvent.press(view.getByTestId('add-account-save'));
    expect(fake.testConnection).not.toHaveBeenCalled();
    expect(fake.createAccount).not.toHaveBeenCalled();
  });
});

describe('AddAccountScreen 安卓系统返回键', () => {
  it('第 3 步按返回退到第 2 步，再按退到第 1 步，表单内容不丢', async () => {
    const fake = fakeClient();
    const { view, goBack } = await renderWizard(fake);
    await goToStep3(view, fake);
    await fireEvent.changeText(view.getByTestId('add-account-credential'), 'app-password-123');

    expect(await pressSystemBack()).toBe(true);
    await waitFor(() => expect(view.getByTestId('add-account-imap-host')).toBeTruthy());
    expect(view.getByTestId('add-account-imap-host').props.value).toBe('imap.163.com');

    expect(await pressSystemBack()).toBe(true);
    await waitFor(() => expect(view.getByTestId('add-account-email')).toBeTruthy());
    expect(view.getByTestId('add-account-email').props.value).toBe(EMAIL);
    expect(goBack).not.toHaveBeenCalled();
  });

  it('第 1 步按返回交给导航器退出，不吞掉返回键', async () => {
    const fake = fakeClient();
    const { view } = await renderWizard(fake);
    await waitFor(() => expect(view.getByTestId('add-account-email')).toBeTruthy());

    expect(await pressSystemBack()).toBe(false);
  });

  it('顶栏返回按钮同样逐级退步', async () => {
    const fake = fakeClient();
    const { view, goBack } = await renderWizard(fake);
    await goToStep3(view, fake);

    await fireEvent.press(view.getByTestId('add-account-back'));
    await waitFor(() => expect(view.getByTestId('add-account-imap-host')).toBeTruthy());
    await fireEvent.press(view.getByTestId('add-account-back'));
    await waitFor(() => expect(view.getByTestId('add-account-email')).toBeTruthy());
    await fireEvent.press(view.getByTestId('add-account-back'));
    await waitFor(() => expect(goBack).toHaveBeenCalled());
  });
});
