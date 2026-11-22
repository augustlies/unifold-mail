import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import * as Clipboard from 'expo-clipboard';

import type { Account, MessageSummary, UnifoldClient, VerificationCode } from '@unifold/shared';

import { clearSnackbars, SnackbarHost } from '../components/SnackbarHost';
import { setMobileLocale } from '../i18n/mobileI18n';
import { ThemeContext, type ThemeContextValue } from '../theme/ThemeProvider';
import { dark, light } from '../theme/tokens';
import { SearchScreen } from './SearchScreen';

// SafeAreaProvider 依赖原生模块，测试里用官方 jest mock 提供固定的 insets / frame。
jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);
// lucide 只发 ESM，jest 默认不转 node_modules；图标不参与断言，全部替换成空组件。
jest.mock('lucide-react-native', () => ({
  CheckCircle2: () => null,
  ChevronUp: () => null,
  ChevronDown: () => null,

  Archive: () => null,
  Star: () => null,
  ArrowLeft: () => null,
  Info: () => null,
  KeyRound: () => null,
  Mail: () => null,
  MailOpen: () => null,
  Paperclip: () => null,
  Search: () => null,
  SearchX: () => null,
  X: () => null,
}));
// 剪贴板是原生模块：只记调用，不碰真机。
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(async () => true) }));

setMobileLocale('zh-CN');

const theme: ThemeContextValue = { mode: 'light', scheme: 'light', colors: light, reduceMotion: false, setMode: () => {} };

const ACCOUNT: Account = {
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
};

const RESULT: MessageSummary = {
  id: 'm1',
  user_id: 'u1',
  account_id: 'a1',
  folder_id: 'f-inbox',
  remote_uid: 1,
  modseq: 1,
  message_id: '<m1@example.test>',
  x_gm_msgid: '',
  x_gm_thrid: '',
  thread_id: 't1',
  in_reply_to: '',
  references_header: '',
  subject: '发票已开具',
  from_name: '财务部',
  from_address: 'finance@example.test',
  to_json: '[]',
  cc_json: '[]',
  bcc_json: '[]',
  reply_to_json: '[]',
  snippet: '本月发票见附件',
  body_fetched: true,
  is_read: true,
  is_starred: false,
  is_answered: false,
  is_draft: false,
  has_attachments: true,
  attachment_names: '发票.pdf',
  size_bytes: 2048,
  sent_at: 0,
  received_at: Date.now() - 600_000,
  created_at: 0,
  updated_at: 0,
  locations: [],
  thread_count: 1,
};

const CODE: VerificationCode = {
  message_id: 'm-code',
  thread_id: 'm-code',
  account_id: 'a1',
  from_name: 'GitHub',
  from_address: 'noreply@github.test',
  subject: 'Your verification code',
  code: '482913',
  received_at: Date.now() - 60_000,
  source: 'rule',
};

interface FakeClient {
  client: UnifoldClient;
  listMessages: jest.Mock;
  listVerificationCodes: jest.Mock;
}

function fakeClient({ messages = [RESULT], codes = [CODE] }: { messages?: MessageSummary[]; codes?: VerificationCode[] } = {}): FakeClient {
  const listMessages = jest.fn(async () => ({ messages, next_cursor: '', total: messages.length }));
  const listVerificationCodes = jest.fn(async () => ({ codes }));
  const client = {
    listAccounts: jest.fn(async () => ({ accounts: [ACCOUNT], total: 1 })),
    listMessages,
    listVerificationCodes,
    batchAction: jest.fn(async () => ({ applied: 1, action: 'archive', count: 1 })),
  } as unknown as UnifoldClient;
  return { client, listMessages, listVerificationCodes };
}

async function renderSearch(
  fake: FakeClient,
  props: { initialAccountId?: string | null; initialQuery?: string; onOpenThread?: (threadId: string) => void } = {},
  activeTheme: ThemeContextValue = theme,
) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(
    <ThemeContext.Provider value={activeTheme}>
      <QueryClientProvider client={queryClient}>
        <SearchScreen client={fake.client} {...props} /><SnackbarHost />
      </QueryClientProvider>
    </ThemeContext.Provider>,
  );
}

beforeEach(() => clearSnackbars());
afterEach(() => jest.clearAllMocks());

describe('SearchScreen 双引擎搜索', () => {
  it('1–2 字短词按原样查询，并提示只扫最近 90 天（范围扫描）', async () => {
    const fake = fakeClient();
    const view = await renderSearch(fake);

    await fireEvent.changeText(view.getByTestId('search-input'), '发票');

    await waitFor(() => expect(fake.listMessages).toHaveBeenCalledWith(expect.objectContaining({ q: '发票', limit: 20 })));
    const params = fake.listMessages.mock.calls[0][0];
    expect(params).not.toHaveProperty('remote');
    expect(params).not.toHaveProperty('accountId');
    expect(view.getByTestId('search-short-hint')).toBeTruthy();
    await waitFor(() => expect(view.getByText('发票已开具')).toBeTruthy());
  });

  it('3 字及以上走全文索引：不显示短词提示，结果照常渲染', async () => {
    const fake = fakeClient();
    const view = await renderSearch(fake);

    await fireEvent.changeText(view.getByTestId('search-input'), '发票报销');

    await waitFor(() => expect(fake.listMessages).toHaveBeenCalledWith(expect.objectContaining({ q: '发票报销' })));
    expect(view.queryByTestId('search-short-hint')).toBeNull();
    await waitFor(() => expect(view.getByTestId('message-row-m1')).toBeTruthy());
  });

  it.each([[false, 'star'], [true, 'unstar']] as const)('在搜索结果切换标星（已标星：%s）', async (starred, action) => {
    const fake = fakeClient({ messages: [{ ...RESULT, is_starred: starred }] });
    const view = await renderSearch(fake, { initialQuery: '发票' });
    const button = await view.findByTestId('message-star-m1');
    await fireEvent.press(button, { stopPropagation: jest.fn() });
    await waitFor(() => expect(fake.client.batchAction).toHaveBeenCalledWith(['m1'], action));
  });

  it('打开「穿透搜索远端服务器」后带 remote=true 重查', async () => {
    const fake = fakeClient();
    const view = await renderSearch(fake, { initialQuery: '发票' });
    await waitFor(() => expect(fake.listMessages).toHaveBeenCalled());

    const row = view.getByTestId('search-remote-row');
    expect(row.props.accessibilityState).toMatchObject({ checked: false });
    await fireEvent.press(row);

    await waitFor(() => expect(fake.listMessages).toHaveBeenLastCalledWith(expect.objectContaining({ q: '发票', remote: true })));
    expect(view.getByTestId('search-remote-row').props.accessibilityState).toMatchObject({ checked: true });
  });

  it('可在具名的当前邮箱和全部邮箱之间来回切换', async () => {
    const fake = fakeClient();
    const view = await renderSearch(fake, { initialAccountId: 'a1', initialQuery: '发票' });

    await waitFor(() => expect(fake.listMessages).toHaveBeenCalledWith(expect.objectContaining({ accountId: 'a1', q: '发票' })));
    await waitFor(() => expect(view.getByText('工作邮箱')).toBeTruthy());

    await fireEvent.press(view.getByTestId('search-scope-all'));

    await waitFor(() => {
      const last = fake.listMessages.mock.calls[fake.listMessages.mock.calls.length - 1][0];
      expect(last).toEqual(expect.objectContaining({ q: '发票' }));
      expect(last).not.toHaveProperty('accountId');
    });

    await fireEvent.press(view.getByText('工作邮箱'));
    await waitFor(() => expect(fake.listMessages).toHaveBeenLastCalledWith(expect.objectContaining({ accountId: 'a1', q: '发票' })));
  });

  it('没有命中时给出空态文案', async () => {
    const fake = fakeClient({ messages: [] });
    const view = await renderSearch(fake, { initialQuery: '发票' });

    await waitFor(() => expect(view.getByText('没有找到匹配的邮件')).toBeTruthy());
    expect(view.getByTestId('search-results').props.data).toEqual([]);
  });

  it('点击搜索结果行直接进入读信页，不就地展开预览', async () => {
    const fake = fakeClient();
    const onOpenThread = jest.fn();
    const view = await renderSearch(fake, { initialQuery: '发票', onOpenThread });

    await waitFor(() => expect(view.getByTestId('message-row-m1')).toBeTruthy());
    await fireEvent.press(view.getByTestId('message-row-m1'));
    expect(onOpenThread).toHaveBeenCalledWith('t1');
  });
});

describe('SearchScreen 近期验证码横条', () => {
  it('按 30 分钟 / 5 条拉取，点卡片写剪贴板并弹「验证码已复制」', async () => {
    const fake = fakeClient();
    const view = await renderSearch(fake);

    await waitFor(() => expect(fake.listVerificationCodes).toHaveBeenCalledWith({ withinMinutes: 30, limit: 5 }));
    await waitFor(() => expect(view.getByText('482913')).toBeTruthy());
    expect(view.getByText('GitHub')).toBeTruthy();

    await fireEvent.press(view.getByTestId('otp-code-m-code'));

    await waitFor(() => expect(Clipboard.setStringAsync).toHaveBeenCalledWith('482913'));
    await waitFor(() => expect(view.getByText('验证码已复制')).toBeTruthy());
  });

  it('服务端返回的形状异常码（全同数字）被二次过滤，不渲染卡片', async () => {
    const fake = fakeClient({ codes: [{ ...CODE, message_id: 'm-bad', code: '000000' }] });
    const view = await renderSearch(fake);

    await waitFor(() => expect(view.getByText('近 30 分钟没有收到验证码')).toBeTruthy());
    expect(view.queryByTestId('otp-code-m-bad')).toBeNull();
  });

  it('服务端返回形状有效但没有关键词近邻的订单号时不渲染', async () => {
    const fake = fakeClient({ codes: [{ ...CODE, message_id: 'm-contextless', code: '725418', subject: '订单 725418 已发货' }] });
    const view = await renderSearch(fake);

    await waitFor(() => expect(view.queryByTestId('otp-code-m-contextless')).toBeNull());
  });

  it('没有近期验证码时显示空态，不渲染卡片', async () => {
    const fake = fakeClient({ codes: [] });
    const view = await renderSearch(fake);

    await waitFor(() => expect(view.getByText('近 30 分钟没有收到验证码')).toBeTruthy());
    expect(view.queryByTestId('otp-code-m-code')).toBeNull();
  });
});

describe('SearchScreen 开关配色', () => {
  it('深色下关闭态拇指用弱文字色，不再与深色轨道糊成一片', async () => {
    const darkTheme: ThemeContextValue = { mode: 'dark', scheme: 'dark', colors: dark, reduceMotion: false, setMode: () => {} };
    const view = await renderSearch(fakeClient(), { initialQuery: '发票' }, darkTheme);
    await waitFor(() => expect(view.getByTestId('search-remote-row')).toBeTruthy());

    // 安卓原生开关把 thumbColor / trackColor 映射成 thumbTintColor / trackColorFor*。
    const toggle = view.getByTestId('search-remote-switch');
    expect(toggle.props.thumbTintColor).toBe(dark.textMuted);
    expect(toggle.props.thumbTintColor).not.toBe(dark.surface);
    expect(toggle.props.trackColorForFalse).toBe(dark.inputBorder);
    expect(toggle.props.trackColorForTrue).toBe(dark.accent);
  });
});
