import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import type { Account, DiscoveryConfig, ProbeResult, UnifoldClient } from '@unifold/shared';

import { SnackbarHost, clearSnackbars } from '../components/SnackbarHost';
import { setMobileLocale } from '../i18n/mobileI18n';
import { m3Light, m3Dark } from '../theme/m3Tokens';
import { ThemeContext, type ThemeContextValue } from '../theme/ThemeProvider';
import { light } from '../theme/tokens';
import { AddAccountScreen } from './AddAccountScreen';

jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);
// lucide 只发 ESM，jest 默认不转 node_modules；图标不参与断言，全部替换成空组件。
jest.mock('lucide-react-native', () => ({ ChevronLeft: () => null, ShieldAlert: () => null, ShieldCheck: () => null, X: () => null }));
jest.mock('expo-web-browser', () => ({ openAuthSessionAsync: jest.fn() }));

setMobileLocale('zh-CN');

const theme: ThemeContextValue = { mode: 'light', scheme: 'light', colors: light, m3Colors: m3Light, reduceMotion: false, setMode: () => {} };
const EMAIL = 'ada@163.com';

function makeDiscovery(): DiscoveryConfig {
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
  };
}

function makeAccount(): Account {
  return {
    id: 'a1', user_id: 'u1', email_address: EMAIL, display_name: EMAIL, color: '#2E2963', provider_code: 'netease',
    auth_type: 'password', imap_host: 'imap.163.com', imap_port: 993, imap_security: 'tls', imap_username: EMAIL,
    send_imap_id: true, receive_only: false, smtp_host: 'smtp.163.com', smtp_port: 465, smtp_security: 'tls',
    smtp_username: EMAIL, key_version: 1, sync_days: 30, sync_enabled: true, status: 'active', last_error: '',
    last_synced_at: 0, created_at: 1, updated_at: 1,
  };
}

function makeProbe(overrides: Partial<ProbeResult> = {}): ProbeResult {
  return { ok: true, imap_ok: true, smtp_ok: true, send_imap_id: true, detail: '', ...overrides };
}

interface FakeClient {
  client: UnifoldClient;
  autodiscover: jest.Mock;
  testConnection: jest.Mock;
  createAccount: jest.Mock;
}

function fakeClient(): FakeClient {
  const autodiscover = jest.fn(async () => makeDiscovery());
  const testConnection = jest.fn(async () => makeProbe());
  const createAccount = jest.fn(async () => makeAccount());
  const client = {
    autodiscover,
    listOAuth2Providers: jest.fn(async () => ({ providers: [] })),
    startOAuth2Authorize: jest.fn(),
    testConnection,
    createAccount,
    listAccounts: jest.fn(async () => ({ accounts: [], total: 0 })),
  } as unknown as UnifoldClient;
  return { client, autodiscover, testConnection, createAccount };
}

type WizardView = Awaited<ReturnType<typeof render>>;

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
async function goToStep2(view: WizardView, fake: FakeClient) {
  await fireEvent.changeText(view.getByTestId('add-account-email'), EMAIL);
  await fireEvent.press(view.getByTestId('add-account-next'));
  await waitFor(() => expect(view.getByTestId('add-account-imap-host')).toBeTruthy());
  expect(fake.autodiscover).toHaveBeenCalledWith(EMAIL);
}

/** 走到第 3 步（服务器已确认）。 */
async function goToStep3(view: WizardView, fake: FakeClient) {
  await goToStep2(view, fake);
  await fireEvent.press(view.getByTestId('add-account-next'));
  await waitFor(() => expect(view.getByTestId('add-account-credential')).toBeTruthy());
}

beforeEach(() => clearSnackbars());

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
    await fireEvent.press(view.getByTestId('add-account-test'));
    await waitFor(() => expect(view.getByTestId('add-account-probe')).toBeTruthy());
    await fireEvent.press(view.getByTestId('add-account-save'));

    await waitFor(() => expect(fake.createAccount).toHaveBeenCalledTimes(1));
    const payload = fake.createAccount.mock.calls[0]![0];
    expect(payload.receive_only).toBe(true);
    expect(payload.smtp).toBeUndefined();
  });

  it('没测通之前保存被拦住，只提示先测试连接', async () => {
    const fake = fakeClient();
    const { view } = await renderWizard(fake);
    await goToStep3(view, fake);

    await fireEvent.changeText(view.getByTestId('add-account-credential'), 'app-password-123');
    expect(view.getByTestId('add-account-save-hint')).toBeTruthy();
    expect(view.getByText('请先测试连接，测试成功后才能保存。')).toBeTruthy();

    await fireEvent.press(view.getByTestId('add-account-save'));
    expect(fake.createAccount).not.toHaveBeenCalled();
  });

  it('测试失败（ok=false）时保存仍然禁用', async () => {
    const fake = fakeClient();
    fake.testConnection.mockResolvedValueOnce(makeProbe({ ok: false, imap_ok: false, detail: 'AUTHENTICATIONFAILED' }));
    const { view } = await renderWizard(fake);
    await goToStep3(view, fake);

    await fireEvent.changeText(view.getByTestId('add-account-credential'), 'wrong-code');
    await fireEvent.press(view.getByTestId('add-account-test'));
    await waitFor(() => expect(view.getByTestId('add-account-probe')).toBeTruthy());
    expect(view.getByText('连接失败')).toBeTruthy();

    await fireEvent.press(view.getByTestId('add-account-save'));
    expect(fake.createAccount).not.toHaveBeenCalled();
  });

  it('测试后改动主机或授权码 → 结果作废，必须重测才能保存', async () => {
    const fake = fakeClient();
    const { view } = await renderWizard(fake);
    await goToStep3(view, fake);

    await fireEvent.changeText(view.getByTestId('add-account-credential'), 'app-password-123');
    await fireEvent.press(view.getByTestId('add-account-test'));
    await waitFor(() => expect(view.getByTestId('add-account-probe')).toBeTruthy());

    // 改授权码：上一次的绿卡立刻消失，提示重测。
    await fireEvent.changeText(view.getByTestId('add-account-credential'), 'app-password-456');
    expect(view.queryByTestId('add-account-probe')).toBeNull();
    expect(view.getByText('服务器或授权码已改动，请重新测试连接。')).toBeTruthy();
    await fireEvent.press(view.getByTestId('add-account-save'));
    expect(fake.createAccount).not.toHaveBeenCalled();

    // 重测通过后可以保存；再改主机端口，结果再次作废。
    await fireEvent.press(view.getByTestId('add-account-test'));
    await waitFor(() => expect(view.getByTestId('add-account-probe')).toBeTruthy());
    await fireEvent.press(view.getByTestId('add-account-prev'));
    await waitFor(() => expect(view.getByTestId('add-account-imap-port')).toBeTruthy());
    await fireEvent.changeText(view.getByTestId('add-account-imap-port'), '1993');
    await fireEvent.press(view.getByTestId('add-account-next'));
    await waitFor(() => expect(view.getByTestId('add-account-credential')).toBeTruthy());
    expect(view.queryByTestId('add-account-probe')).toBeNull();
    await fireEvent.press(view.getByTestId('add-account-save'));
    expect(fake.createAccount).not.toHaveBeenCalled();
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
