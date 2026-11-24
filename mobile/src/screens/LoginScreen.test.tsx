import * as RN from 'react-native';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';

import { createAuthStore, type AuthStore } from '../auth/authStore';
import { setMobileLocale } from '../i18n/mobileI18n';
import type { StoredSession } from '../auth/secureSession';
import { m3Light, m3Dark } from '../theme/m3Tokens';
import { ThemeContext, type ThemeContextValue } from '../theme/ThemeProvider';
import { light } from '../theme/tokens';
import { LoginScreen } from './LoginScreen';

// SafeAreaProvider 依赖原生模块，测试里用官方 jest mock 提供固定的 insets / frame。
jest.mock('react-native-safe-area-context', () =>
  jest.requireActual('react-native-safe-area-context/jest/mock').default,
);
// lucide 只发 ESM，jest 默认不转 node_modules；图标本身不参与断言，直接替换成空组件。
jest.mock('lucide-react-native', () => ({ Eye: () => null, EyeOff: () => null }));

// jest 环境的系统语言是 en-US；断言按中文词典走，顺便覆盖 setMobileLocale。
setMobileLocale('zh-CN');

const BASE = 'https://mail.example.test';
const SESSION = { username: 'ada', role: 'owner', expires_at: '2030-01-01T00:00:00Z' };
const theme: ThemeContextValue = { mode: 'light', scheme: 'light', colors: light, m3Colors: m3Light, reduceMotion: false, setMode: () => {} };

function ok(data: unknown): Response {
  return new Response(JSON.stringify({ data }), { status: 200, headers: { 'Content-Type': 'application/json' } });
}

function fail(code: string, status: number): Response {
  return new Response(JSON.stringify({ error: { code, message: code } }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

type Handler = (path: string, body?: Record<string, unknown>) => Response;

/** 造一个已跑完启动校验（anonymous）的状态机，网络与存储全部走假实现。 */
async function setup(handler: Handler, stored: StoredSession | null = null): Promise<AuthStore> {
  const store = createAuthStore({
    fetch: (async (url: string, init?: { body?: string }) =>
      handler(url.replace(BASE, ''), init?.body ? JSON.parse(init.body) : undefined)) as unknown as typeof globalThis.fetch,
    load: async () => stored,
    save: async () => {},
    clear: async () => {},
    retryDelayMs: 0,
  });
  await store.getState().checkSession();
  return store;
}

async function renderLogin(store: AuthStore, onAuthenticated = jest.fn()) {
  const view = await render(
    <ThemeContext.Provider value={theme}>
      <LoginScreen store={store} onAuthenticated={onAuthenticated} />
    </ThemeContext.Provider>,
  );
  return { view, onAuthenticated };
}

async function fillCredentials(
  view: Awaited<ReturnType<typeof render>>,
  values: { serverUrl?: string; username?: string; password?: string } = {},
) {
  await fireEvent.changeText(view.getByTestId('login-server-url'), values.serverUrl ?? BASE);
  await fireEvent.changeText(view.getByTestId('login-username'), values.username ?? 'ada');
  await fireEvent.changeText(view.getByTestId('login-password'), values.password ?? 'correct horse');
}

describe('LoginScreen 账号密码步骤', () => {
  it('渲染品牌、服务器地址、用户名、密码，未填完时提交按钮禁用', async () => {
    const store = await setup(() => ok(SESSION));
    const { view } = await renderLogin(store);

    expect(view.getByText('归一')).toBeTruthy();
    expect(view.getByText('使用管理员账号进入「归一」')).toBeTruthy();
    expect(view.getByTestId('login-server-url').props.placeholder).toBe('服务器地址');
    expect(view.getByTestId('login-username').props.placeholder).toBe('用户名');
    expect(view.getByTestId('login-password').props.placeholder).toBe('密码');
    expect(view.getByTestId('login-submit').props.accessibilityState).toMatchObject({ disabled: true });
  });

  it('服务器地址不是 http/https 时提示错误且不发请求', async () => {
    const paths: string[] = [];
    const store = await setup((path) => {
      paths.push(path);
      return ok(SESSION);
    });
    const { view } = await renderLogin(store);

    await fillCredentials(view, { serverUrl: 'mail.example.test' });
    await fireEvent.press(view.getByTestId('login-submit'));

    expect(view.getByTestId('login-server-url').props.accessibilityHint).toBe('请填写以 http:// 或 https:// 开头的服务器地址。');
    expect(paths).toEqual([]);
  });

  it('提交成功后进入已登录并回调 onAuthenticated', async () => {
    const bodies: Array<Record<string, unknown> | undefined> = [];
    const store = await setup((path, body) => {
      if (path !== '/api/v1/auth/login') return ok(SESSION);
      bodies.push(body);
      return ok({ access_token: 'a1', refresh_token: 'r1' });
    });
    const { view, onAuthenticated } = await renderLogin(store);

    await fillCredentials(view, { serverUrl: `${BASE}/` });
    await fireEvent.press(view.getByTestId('login-submit'));

    await waitFor(() => expect(store.getState().phase).toBe('authenticated'));
    expect(onAuthenticated).toHaveBeenCalledTimes(1);
    expect(bodies[0]).toMatchObject({ username: 'ada', password: 'correct horse', client: 'mobile' });
  });

  it('账号密码错误时显示错误文案并留在登录页', async () => {
    const store = await setup(() => fail('INVALID_CREDENTIALS', 401));
    const { view } = await renderLogin(store);

    await fillCredentials(view);
    await fireEvent.press(view.getByTestId('login-submit'));

    await waitFor(() => expect(view.getByText('用户名或密码不正确。')).toBeTruthy());
    expect(store.getState().phase).toBe('anonymous');
  });

  it('密码默认隐藏，点按显隐开关后明文显示', async () => {
    const store = await setup(() => ok(SESSION));
    const { view } = await renderLogin(store);

    expect(view.getByTestId('login-password').props.secureTextEntry).toBe(true);
    await fireEvent.press(view.getByTestId('login-toggle-password'));
    expect(view.getByTestId('login-password').props.secureTextEntry).toBe(false);
  });
});

describe('LoginScreen 两步验证步骤', () => {
  async function totpStore(handler: Handler): Promise<AuthStore> {
    const store = await setup(handler);
    await store.getState().login({ serverUrl: BASE, username: 'ada', password: 'pw' });
    return store;
  }

  const requireTotp: Handler = (path) =>
    path === '/api/v1/auth/login' ? ok({ require_totp: true, totp_ticket: 't1' }) : ok({ access_token: 'a2' });

  it('显示动态码输入，满 6 位才可提交，提交后进入已登录', async () => {
    const store = await totpStore(requireTotp);
    const { view } = await renderLogin(store);

    expect(view.getByText('两步验证')).toBeTruthy();
    expect(view.getByText('请输入身份验证器中的 6 位动态码。')).toBeTruthy();
    expect(view.getByTestId('totp-submit').props.accessibilityState).toMatchObject({ disabled: true });

    await fireEvent.changeText(view.getByTestId('totp-code'), '123456');
    expect(view.getByTestId('totp-submit').props.accessibilityState).toMatchObject({ disabled: false });
    await fireEvent.press(view.getByTestId('totp-submit'));

    await waitFor(() => expect(store.getState().phase).toBe('authenticated'));
  });

  it('切到恢复码后提示 8 位恢复码，「返回重填账号」回到账号步骤并预填用户名', async () => {
    const store = await totpStore(requireTotp);
    const { view } = await renderLogin(store);

    await fireEvent.press(view.getByTestId('totp-toggle-recovery'));
    expect(view.getByText('请输入 8 位一次性恢复码（形如 A1B2-C3D4）。')).toBeTruthy();

    await fireEvent.press(view.getByTestId('totp-back'));
    expect(store.getState().phase).toBe('anonymous');
    expect(view.getByText('使用管理员账号进入「归一」')).toBeTruthy();
    expect(view.getByTestId('login-username').props.value).toBe('ada');
  });

  it('动态码错误时显示错误文案并留在两步验证', async () => {
    const store = await totpStore((path) =>
      path === '/api/v1/auth/login' ? ok({ require_totp: true, totp_ticket: 't1' }) : fail('INVALID_TOTP', 401),
    );
    const { view } = await renderLogin(store);

    await fireEvent.changeText(view.getByTestId('totp-code'), '000000');
    await fireEvent.press(view.getByTestId('totp-submit'));

    await waitFor(() => expect(view.getByText('动态码或恢复码不正确，请重试。')).toBeTruthy());
    expect(store.getState().phase).toBe('totp_required');
  });
});

describe('LoginScreen 矮屏适配', () => {
  const originalWindow = RN.Dimensions.get('window');
  afterEach(async () => {
    await act(async () => {
      RN.Dimensions.set({ window: originalWindow });
    });
  });

  it('窗口高度 < 720dp（360×640）时品牌区收紧，登录按钮仍可正常提交', async () => {
    RN.Dimensions.set({ window: { width: 360, height: 640, scale: 2, fontScale: 1 } });
    const store = await setup(() => ok(SESSION));
    const loginSpy = jest.spyOn(store.getState(), 'login');
    const { view } = await renderLogin(store);

    const brand = view.getByTestId('login-brand');
    expect(RN.StyleSheet.flatten(brand.props.style).gap).toBe(2);

    await fillCredentials(view);
    expect(view.getByTestId('login-submit').props.accessibilityState).toMatchObject({ disabled: false });
    await fireEvent.press(view.getByTestId('login-submit'));
    await waitFor(() => expect(loginSpy).toHaveBeenCalledTimes(1));
  });

  it('窗口高度 ≥ 720dp 时品牌区保持原间距', async () => {
    RN.Dimensions.set({ window: { width: 412, height: 915, scale: 2.6, fontScale: 1 } });
    const store = await setup(() => ok(SESSION));
    const { view } = await renderLogin(store);

    const brand = view.getByTestId('login-brand');
    expect(RN.StyleSheet.flatten(brand.props.style).gap).toBe(4);
  });
});
