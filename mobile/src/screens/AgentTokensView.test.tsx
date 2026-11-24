import { fireEvent, render, waitFor, within } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import * as Clipboard from 'expo-clipboard';
import { StyleSheet } from 'react-native';

import type { AgentToken, CreateAgentTokenResult, UnifoldClient } from '@unifold/shared';

import { SnackbarHost, clearSnackbars } from '../components/SnackbarHost';
import { formatDateTime } from '../i18n/formatDateTime';
import { setMobileLocale } from '../i18n/mobileI18n';
import { m3Light, m3Dark } from '../theme/m3Tokens';
import { ThemeContext, type ThemeContextValue } from '../theme/ThemeProvider';
import { light } from '../theme/tokens';
import { AgentTokensView } from './AgentTokensView';

// SafeAreaProvider 依赖原生模块，测试里用官方 jest mock 提供固定的 insets / frame。
jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);
// lucide 只发 ESM，jest 默认不转 node_modules；图标不参与断言，全部替换成空组件。
jest.mock('lucide-react-native', () => ({
  AlertTriangle: () => null,
  Check: () => null,
  KeyRound: () => null,
  Plus: () => null,
  Trash2: () => null,
  X: () => null,
}));
// 剪贴板是原生模块：只断言「写了什么」，绝不打印令牌明文。
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(async () => true) }));

setMobileLocale('zh-CN');

const theme: ThemeContextValue = { mode: 'light', scheme: 'light', colors: light, m3Colors: m3Light, reduceMotion: false, setMode: () => {} };
const DAY_MS = 24 * 60 * 60 * 1000;

function makeToken(overrides: Partial<AgentToken> = {}): AgentToken {
  return {
    id: 't1',
    user_id: 'u1',
    name: '收件箱助手',
    token_prefix: 'gy_pat_abc12',
    permission_level: 'send',
    allowed_account_ids: ['*'],
    require_send_approval: true,
    daily_send_limit: 20,
    expires_at: Date.now() + 30 * DAY_MS,
    last_used_at: 0,
    revoked_at: 0,
    created_at: Date.now() - DAY_MS,
    ...overrides,
  };
}

interface FakeClient {
  client: UnifoldClient;
  listAgentTokens: jest.Mock;
  createAgentToken: jest.Mock;
  revokeAgentToken: jest.Mock;
  listAccounts: jest.Mock;
}

function fakeClient(rows: AgentToken[]): FakeClient {
  const listAgentTokens = jest.fn(async () => ({ tokens: rows }));
  const createAgentToken = jest.fn(async () => {
    const token = 'gy_pat_plaintext_only_once';
    return { ...makeToken({ id: 't9', name: '新助手' }), token } as CreateAgentTokenResult;
  });
  const revokeAgentToken = jest.fn(async (id: string) => makeToken({ id, revoked_at: Date.now() }));
  const listAccounts = jest.fn(async () => ({
    accounts: [{ id: 'a1', email_address: 'ada@example.test' }],
    total: 1,
  }));
  const client = { listAgentTokens, createAgentToken, revokeAgentToken, listAccounts } as unknown as UnifoldClient;
  return { client, listAgentTokens, createAgentToken, revokeAgentToken, listAccounts };
}

type View = Awaited<ReturnType<typeof render>>;

async function renderView(fake: FakeClient): Promise<View> {
  // mutations.gcTime=0：否则 useMutation 会在缓存里挂 5 分钟定时器，jest 进程退不出去。
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { gcTime: 0 } } });
  return render(
    <ThemeContext.Provider value={theme}>
      <QueryClientProvider client={queryClient}>
        <AgentTokensView client={fake.client} serverUrl="https://mail.example.test" />
        <SnackbarHost />
      </QueryClientProvider>
    </ThemeContext.Provider>,
  );
}

/** 打开创建表单并等它挂载。 */
async function openCreate(view: View) {
  await fireEvent.press(view.getByTestId('tokens-create'));
  await waitFor(() => expect(view.getByTestId('create-token-modal')).toBeTruthy());
}

/** 填名称 → 选权限 → 提交。 */
async function submitCreate(view: View, permission: 'read' | 'organize' | 'send') {
  await openCreate(view);
  await fireEvent.changeText(view.getByTestId('create-token-name'), '助手');
  await fireEvent.press(view.getByTestId(`permission-${permission}`));
  await fireEvent.press(view.getByTestId('create-token-submit'));
}

beforeEach(() => {
  clearSnackbars();
  (Clipboard.setStringAsync as jest.Mock).mockClear();
});
afterEach(() => {
  jest.restoreAllMocks();
  setMobileLocale('zh-CN');
});

describe('AgentTokensView 列表', () => {
  it('列出令牌的名称、等宽前缀、权限徽章、范围与发信策略', async () => {
    const fake = fakeClient([makeToken()]);
    const view = await renderView(fake);

    await waitFor(() => expect(view.getByText('收件箱助手')).toBeTruthy());
    expect(fake.listAgentTokens).toHaveBeenCalledTimes(1);
    expect(view.getByText('gy_pat_abc12…')).toBeTruthy();
    expect(within(view.getByTestId('agent-token-badge-t1')).getByText('允许发信')).toBeTruthy();
    expect(view.getByText('全部邮箱')).toBeTruthy();
    expect(view.getByText('发信需人工确认')).toBeTruthy();
    expect(view.getByText('从未使用')).toBeTruthy();
    expect(view.getByTestId('token-revoke-t1')).toBeTruthy();
  });

  it('元信息标签统一不带冒号、固定同一列宽，值左边缘对齐成一列', async () => {
    const fake = fakeClient([makeToken()]);
    const view = await renderView(fake);
    await waitFor(() => expect(view.getByTestId('agent-token-t1')).toBeTruthy());

    const card = within(view.getByTestId('agent-token-t1'));
    const labels = ['邮箱范围', '发信确认', '最近使用', '过期时间'].map((label) => card.getByText(label));
    const widths = labels.map((node) => StyleSheet.flatten(node.props.style).width);
    expect(widths).toEqual([76, 76, 76, 76]);
    expect(card.queryByText('邮箱范围：')).toBeNull();
    // 值节点吃满剩余宽度，四行值的左边缘落在同一条竖线上。
    expect(StyleSheet.flatten(card.getByText('全部邮箱').props.style).flex).toBe(1);
  });

  it('时间按当前界面语言格式化：中文 24 小时制、英文 12 小时制', async () => {
    const ms = new Date(new Date().getFullYear(), 4, 6, 8, 30).getTime();
    const fake = fakeClient([makeToken({ last_used_at: ms, expires_at: ms })]);

    const zh = await renderView(fake);
    await waitFor(() => expect(zh.getByTestId('agent-token-t1')).toBeTruthy());
    expect(within(zh.getByTestId('agent-token-t1')).getAllByText('05/06 08:30')).toHaveLength(2);

    setMobileLocale('en-US');
    const en = await renderView(fakeClient([makeToken({ last_used_at: ms, expires_at: ms })]));
    await waitFor(() => expect(en.getByTestId('agent-token-t1')).toBeTruthy());
    expect(within(en.getByTestId('agent-token-t1')).getAllByText('05/06, 8:30 AM')).toHaveLength(2);
    expect(formatDateTime(ms)).toBe('05/06, 8:30 AM');
  });

  it('已吊销的令牌显示「已吊销」徽章与吊销时间，且没有吊销按钮', async () => {
    const revoked = makeToken({ id: 't2', name: '旧助手', revoked_at: Date.now() - 60_000 });
    const view = await renderView(fakeClient([revoked]));

    await waitFor(() => expect(view.getByText('旧助手')).toBeTruthy());
    expect(within(view.getByTestId('agent-token-badge-t2')).getByText('已吊销')).toBeTruthy();
    expect(view.queryByTestId('token-revoke-t2')).toBeNull();
  });
});

describe('AgentTokensView 签发三档权限', () => {
  it('只读档：默认全部邮箱、需人工确认、30 天后过期', async () => {
    const fake = fakeClient([]);
    const view = await renderView(fake);
    await submitCreate(view, 'read');

    await waitFor(() => expect(fake.createAgentToken).toHaveBeenCalledTimes(1));
    const payload = fake.createAgentToken.mock.calls[0][0];
    expect(payload).toMatchObject({ name: '助手', permission_level: 'read', allowed_account_ids: ['*'], require_send_approval: true });
    expect(payload.expires_at).toBeGreaterThan(Date.now());
  });

  it('整理档：同样不能发信，仍带人工确认默认值', async () => {
    const fake = fakeClient([]);
    const view = await renderView(fake);
    await submitCreate(view, 'organize');

    await waitFor(() => expect(fake.createAgentToken).toHaveBeenCalledTimes(1));
    expect(fake.createAgentToken.mock.calls[0][0]).toMatchObject({ permission_level: 'organize', require_send_approval: true });
  });

  it('发信档：默认开启人工确认，不带每日上限', async () => {
    const fake = fakeClient([]);
    const view = await renderView(fake);
    await submitCreate(view, 'send');

    await waitFor(() => expect(fake.createAgentToken).toHaveBeenCalledTimes(1));
    const payload = fake.createAgentToken.mock.calls[0][0];
    expect(payload).toMatchObject({ permission_level: 'send', require_send_approval: true });
    expect(payload.daily_send_limit).toBeUndefined();
  });

  it('没填名称或没选权限时不发请求，并给出字段错误', async () => {
    const fake = fakeClient([]);
    const view = await renderView(fake);
    await openCreate(view);
    await fireEvent.press(view.getByTestId('create-token-submit'));

    await waitFor(() => expect(view.getByText('请填写令牌名称，便于日后辨认。')).toBeTruthy());
    expect(view.getByText('请选择一档权限。')).toBeTruthy();
    expect(fake.createAgentToken).not.toHaveBeenCalled();
  });
});

describe('AgentTokensView 关闭人工确认', () => {
  async function openSendForm(view: View) {
    await openCreate(view);
    await fireEvent.changeText(view.getByTestId('create-token-name'), '助手');
    await fireEvent.press(view.getByTestId('permission-send'));
  }

  it('关闭开关先弹高风险二次确认，取消则保持开启', async () => {
    const view = await renderView(fakeClient([]));
    await openSendForm(view);
    const toggle = view.getByTestId('send-approval-switch');

    await fireEvent(toggle, 'valueChange', false);
    await waitFor(() => expect(view.getByTestId('disable-approval-dialog')).toBeTruthy());
    await fireEvent.press(view.getByTestId('disable-approval-cancel'));

    await waitFor(() => expect(view.queryByTestId('disable-approval-dialog')).toBeNull());
    // 仍是「需人工确认」：没有出现每日上限输入框。
    expect(view.queryByTestId('daily-limit')).toBeNull();
  });

  it('确认关闭后出现每日上限，非法上限拦下不提交', async () => {
    const fake = fakeClient([]);
    const view = await renderView(fake);
    await openSendForm(view);

    await fireEvent(view.getByTestId('send-approval-switch'), 'valueChange', false);
    await waitFor(() => expect(view.getByTestId('disable-approval-dialog')).toBeTruthy());
    await fireEvent.press(view.getByTestId('disable-approval-confirm'));
    await waitFor(() => expect(view.getByTestId('daily-limit')).toBeTruthy());

    await fireEvent.changeText(view.getByTestId('daily-limit'), '0');
    await fireEvent.press(view.getByTestId('create-token-submit'));
    await waitFor(() => expect(view.getByText('每日上限必须是 1 到 500 之间的整数。')).toBeTruthy());
    expect(fake.createAgentToken).not.toHaveBeenCalled();

    await fireEvent.changeText(view.getByTestId('daily-limit'), '501');
    await fireEvent.press(view.getByTestId('create-token-submit'));
    expect(fake.createAgentToken).not.toHaveBeenCalled();
  });

  it('合法上限随请求体提交，require_send_approval 为 false', async () => {
    const fake = fakeClient([]);
    const view = await renderView(fake);
    await openSendForm(view);
    await fireEvent(view.getByTestId('send-approval-switch'), 'valueChange', false);
    await waitFor(() => expect(view.getByTestId('disable-approval-dialog')).toBeTruthy());
    await fireEvent.press(view.getByTestId('disable-approval-confirm'));
    await waitFor(() => expect(view.getByTestId('daily-limit')).toBeTruthy());
    await fireEvent.changeText(view.getByTestId('daily-limit'), '30');
    await fireEvent.press(view.getByTestId('create-token-submit'));

    await waitFor(() => expect(fake.createAgentToken).toHaveBeenCalledTimes(1));
    expect(fake.createAgentToken.mock.calls[0][0]).toMatchObject({ require_send_approval: false, daily_send_limit: 30 });
  });
});

describe('AgentTokensView 一次性明文', () => {
  it('创建成功后展示完整明文，复制按钮写剪贴板，关闭要二次确认', async () => {
    const fake = fakeClient([]);
    const view = await renderView(fake);
    await submitCreate(view, 'read');

    await waitFor(() => expect(view.getByTestId('token-created-dialog')).toBeTruthy());
    expect(view.getByTestId('token-plaintext').props.children).toBe('gy_pat_plaintext_only_once');

    await fireEvent.press(view.getByTestId('copy-token'));
    await waitFor(() => expect(Clipboard.setStringAsync).toHaveBeenCalledWith('gy_pat_plaintext_only_once'));

    await fireEvent.press(view.getByTestId('token-close'));
    await waitFor(() => expect(view.getByTestId('token-close-dialog')).toBeTruthy());
    await fireEvent.press(view.getByTestId('token-close-cancel'));
    await waitFor(() => expect(view.queryByTestId('token-close-dialog')).toBeNull());
    expect(view.getByTestId('token-created-dialog')).toBeTruthy();

    await fireEvent.press(view.getByTestId('token-close'));
    await waitFor(() => expect(view.getByTestId('token-close-dialog')).toBeTruthy());
    await fireEvent.press(view.getByTestId('token-close-confirm'));
    await waitFor(() => expect(view.queryByTestId('token-created-dialog')).toBeNull());
  });
});

describe('AgentTokensView 二次签发的对话框状态', () => {
  it('第二次签发是干净状态：没有「已复制」态，也没有关闭确认遮罩', async () => {
    const fake = fakeClient([]);
    fake.createAgentToken
      .mockResolvedValueOnce({ ...makeToken({ id: 't9', name: '新助手' }), token: 'gy_pat_first_only_once' })
      .mockResolvedValueOnce({ ...makeToken({ id: 't10', name: '新助手' }), token: 'gy_pat_second_only_once' });
    const view = await renderView(fake);

    await submitCreate(view, 'read');
    await waitFor(() => expect(view.getByTestId('token-plaintext').props.children).toBe('gy_pat_first_only_once'));
    const freshFill = StyleSheet.flatten(view.getByTestId('copy-token').props.style).backgroundColor;

    await fireEvent.press(view.getByTestId('copy-token'));
    await waitFor(() => expect(StyleSheet.flatten(view.getByTestId('copy-token').props.style).backgroundColor).not.toBe(freshFill));

    await fireEvent.press(view.getByTestId('token-close'));
    await waitFor(() => expect(view.getByTestId('token-close-dialog')).toBeTruthy());
    await fireEvent.press(view.getByTestId('token-close-confirm'));
    await waitFor(() => expect(view.queryByTestId('token-created-dialog')).toBeNull());

    await submitCreate(view, 'read');
    await waitFor(() => expect(view.getByTestId('token-plaintext').props.children).toBe('gy_pat_second_only_once'));
    expect(view.queryByTestId('token-close-dialog')).toBeNull();
    expect(StyleSheet.flatten(view.getByTestId('copy-token').props.style).backgroundColor).toBe(freshFill);
  });
});

describe('AgentTokensView 吊销', () => {
  it('吊销先二次确认，取消不发请求', async () => {
    const fake = fakeClient([makeToken()]);
    const view = await renderView(fake);
    await waitFor(() => expect(view.getByTestId('token-revoke-t1')).toBeTruthy());

    await fireEvent.press(view.getByTestId('token-revoke-t1'));
    await waitFor(() => expect(view.getByTestId('token-revoke-dialog')).toBeTruthy());
    await fireEvent.press(view.getByTestId('token-revoke-cancel'));

    await waitFor(() => expect(view.queryByTestId('token-revoke-dialog')).toBeNull());
    expect(fake.revokeAgentToken).not.toHaveBeenCalled();
  });

  it('确认后调 revokeAgentToken、刷新列表并提示', async () => {
    const fake = fakeClient([makeToken()]);
    const view = await renderView(fake);
    await waitFor(() => expect(view.getByTestId('token-revoke-t1')).toBeTruthy());

    await fireEvent.press(view.getByTestId('token-revoke-t1'));
    await waitFor(() => expect(view.getByTestId('token-revoke-dialog')).toBeTruthy());
    await fireEvent.press(view.getByTestId('token-revoke-confirm'));

    await waitFor(() => expect(fake.revokeAgentToken).toHaveBeenCalledWith('t1'));
    await waitFor(() => expect(fake.listAgentTokens.mock.calls.length).toBeGreaterThan(1));
    await waitFor(() => expect(view.getByText('已吊销「收件箱助手」，该令牌立即失效。')).toBeTruthy());
  });
});
