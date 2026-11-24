/**
 * M9-T17 安卓控制台全链路集成测试（CI / 无模拟器可跑）。两条用例串成一条链：
 * 启动读 SecureStore 恢复登录 → 收件箱分类筛选 → 读信（正文消毒后才进 WebView、验证码
 * 一键复制）→ SSE `approval.pending` 弹提示且待审批角标 +1 → 审批「已读闸门 + 二次确认」
 * → 创建 AI 令牌并复制一次性明文 → 断网冷启动读磁盘缓存 → 登出擦干净 SecureStore 与
 * AsyncStorage。原生依赖全换内存假实现，后端换只回固定信封的假 fetch；不打日志、不落凭据。
 *
 * 窗口固定 1000dp 走双栏（读信内嵌右栏）：jest 里没有原生栈事件，窄屏压栈返回后主壳自身的
 * 状态更新不重渲染，同一用例内二次 render 的根同样按不动，所以拆成两条用例接力。
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import * as Clipboard from 'expo-clipboard';
import { AppState } from 'react-native';
import type { Account, ApprovalListItem, MessageSummary } from '@unifold/shared';
import { App } from '../App';
import { useAuthStore } from '../auth/authStore';
import { SESSION_STORAGE_KEY } from '../auth/secureSession';
import { clearSnackbars } from '../components/SnackbarHost';
import { t, setMobileLocale } from '../i18n/mobileI18n';
import { PENDING_POLL_MS } from '../navigation/AdaptiveScaffold';
import { MAIL_CACHE_KEY_PREFIX } from '../offline/queryPersistence';
// 双栏布局：读信内嵌右栏，不压原生栈（见文件头注释）。
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => ({ width: 1000, height: 800, scale: 2, fontScale: 1 }),
}));
// SafeAreaProvider 依赖原生模块，测试里用官方 jest mock 提供固定的 insets / frame。
jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);
// lucide 只发 ESM，jest 默认不转 node_modules；图标不参与断言，全部换成空组件。
jest.mock('lucide-react-native', () => {
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  const Icon = () => <View />;
  return new Proxy({
  Star: () => null,
  CheckCircle2: () => null,
  ChevronUp: () => null,
  ChevronDown: () => null,
}, { get: () => Icon });
});
// WebView 没有原生模块：换成 View 并把 props 收集起来，用来断言「进 WebView 的 HTML 已消毒」。
jest.mock('react-native-webview', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  const RN = jest.requireActual<typeof import('react-native')>('react-native');
  const seen: Record<string, unknown>[] = [];
  return {
    __seen: seen,
    WebView: (props: Record<string, unknown>) => {
      seen.push(props);
      return React.createElement(RN.View, { testID: props.testID as string });
    },
  };
});
// expo/fetch 是 App 唯一的网络出口：转给用例自己的假后端。
jest.mock('expo/fetch', () => {
  const state: { handler: ((url: string, init?: RequestInit) => Promise<Response>) | null } = { handler: null };
  return {
    __state: state,
    fetch: (url: string, init?: RequestInit) =>
      (state.handler ? state.handler(url, init) : Promise.reject(new Error('no fake server'))),
  };
});
// SecureStore 换成内存 Map，好在断言里直接看「登出后还剩什么」。
jest.mock('expo-secure-store', () => {
  const store = new Map<string, string>();
  return {
    __store: store,
    getItemAsync: async (key: string) => store.get(key) ?? null,
    setItemAsync: async (key: string, value: string) => { store.set(key, value); },
    deleteItemAsync: async (key: string) => { store.delete(key); },
  };
});
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(async () => true) }));
jest.mock('@react-native-async-storage/async-storage', () => jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'));
jest.mock('@react-native-community/netinfo', () => jest.requireActual('@react-native-community/netinfo/jest/netinfo-mock'));
// 通知已授权：只走「注册后台兜底轮询」分支，不弹权限 Snackbar 干扰断言。
jest.mock('expo-notifications', () => ({
  AndroidImportance: { DEFAULT: 5, HIGH: 6 },
  setNotificationChannelAsync: jest.fn(async () => null),
  getPermissionsAsync: jest.fn(async () => ({ granted: true, canAskAgain: false })),
  requestPermissionsAsync: jest.fn(async () => ({ granted: true, canAskAgain: false })),
  scheduleNotificationAsync: jest.fn(async () => 'n1'),
  addNotificationResponseReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
  getLastNotificationResponse: jest.fn(() => null),
  clearLastNotificationResponse: jest.fn(),
  dismissAllNotificationsAsync: jest.fn(async () => undefined),
}));
jest.mock('expo-task-manager', () => ({
  isTaskDefined: jest.fn(() => true), defineTask: jest.fn(), isTaskRegisteredAsync: jest.fn(async () => false),
}));
jest.mock('expo-background-fetch', () => ({
  BackgroundFetchStatus: { Available: 3 }, BackgroundFetchResult: { NoData: 1, NewData: 2, Failed: 3 },
  getStatusAsync: jest.fn(async () => 3), registerTaskAsync: jest.fn(async () => undefined),
  unregisterTaskAsync: jest.fn(async () => undefined),
}));
const SERVER = 'https://mail.example.test';
const NOW = 1_760_000_000_000;
const PLAINTEXT = 'gy_pat_T17OneTimePlaintext';
const OTP_CODE = '482913';
const XSS_HTML = `<p>您好，本次登录验证码是 ${OTP_CODE}。</p><script>alert(1)</script><img src=x onerror="alert(2)">`;
const fetchState = jest.requireMock<{ __state: { handler: ((url: string, init?: RequestInit) => Promise<Response>) | null } }>('expo/fetch').__state;
const secureStore = jest.requireMock<{ __store: Map<string, string> }>('expo-secure-store').__store;
const webviews = jest.requireMock<{ __seen: Record<string, unknown>[] }>('react-native-webview').__seen;
const clipboard = jest.requireMock<{ setStringAsync: jest.Mock }>('expo-clipboard');
setMobileLocale('zh-CN');
const ACCOUNT = {
  id: 'a1', user_id: 'u1', email_address: 'ada@example.test', display_name: '工作邮箱', color: '#1B3B8B',
  provider_code: 'generic', auth_type: 'password', imap_host: 'imap.example.test', imap_port: 993,
  imap_security: 'tls', imap_username: 'ada@example.test', send_imap_id: false, receive_only: false,
  smtp_host: 'smtp.example.test', smtp_port: 465, smtp_security: 'tls', smtp_username: 'ada@example.test',
  key_version: 1, sync_days: 30, sync_enabled: true, status: 'active', last_error: '', last_synced_at: NOW,
  created_at: NOW, updated_at: NOW,
} as unknown as Account;
function makeMessage(id: string, overrides: Partial<MessageSummary> = {}): MessageSummary {
  return {
    id, user_id: 'u1', account_id: 'a1', folder_id: 'f1', remote_uid: 1, modseq: 1,
    message_id: `<${id}@example.test>`, x_gm_msgid: '', x_gm_thrid: '', thread_id: `th-${id}`,
    in_reply_to: '', references_header: '', subject: '主题', from_name: 'Ada', from_address: 'ada@example.test',
    to_json: '[]', cc_json: '[]', bcc_json: '[]', reply_to_json: '[]', snippet: '', body_fetched: true,
    is_read: false, is_starred: false, is_answered: false, is_draft: false, has_attachments: false,
    attachment_names: '', size_bytes: 2048, sent_at: NOW, received_at: NOW, created_at: NOW, updated_at: NOW,
    locations: [{ account_id: 'a1', folder_id: 'f1', folder_role: 'inbox' }], thread_count: 1, ...overrides,
  };
}
const MESSAGES: MessageSummary[] = [makeMessage('m1', { subject: '周报：本周进展', snippet: '本周完成了控制台' }),
  makeMessage('m2', { subject: '登录验证码', is_read: true })];
const APPROVAL: ApprovalListItem = {
  id: 'ap1', status: 'pending', from_account_id: 'a1',
  from_account: { id: 'a1', email_address: 'ada@example.test', display_name: '工作邮箱' },
  to: ['boss@example.test'], cc: [], bcc: [], subject: '周报：本周进展', body_preview: '本周完成了审批中心',
  token_id: 't1', token_name: '助手令牌', token_prefix: 'gy_pat_abcd', created_at: NOW, reviewed_at: 0, sent_at: 0, error_message: '',
};
const APPROVAL_DETAIL = {
  ...APPROVAL, body_text: '本周完成了审批中心，下周接 SSE。', body_html: '<p>本周完成了审批中心，下周接 SSE。</p>',
  body_html_text: '本周完成了审批中心，下周接 SSE。', display_body: 'html', body_mismatch: false,
};
const TOKEN = {
  id: 't1', user_id: 'u1', name: '助手令牌', token_prefix: 'gy_pat_T17', permission_level: 'read',
  allowed_account_ids: ['*'], require_send_approval: true, daily_send_limit: 50, expires_at: 0, last_used_at: 0,
  revoked_at: 0, created_at: NOW,
};
const ok = (data: unknown): Response => ({ ok: true, status: 200, json: async () => ({ data }) }) as unknown as Response;
const fail = (status: number, code: string): Response =>
  ({ ok: false, status, json: async () => ({ error: { code, message: code } }) }) as unknown as Response;
/** 可手动推帧的 SSE 流：读端只回 `value/done`，不依赖真实网络。 */
function createSseStream() {
  const queue: string[] = [];
  const encoder = new TextEncoder();
  let waiter: ((chunk: { value: Uint8Array; done: boolean }) => void) | null = null;
  return {
    response: {
      ok: true, status: 200,
      body: { getReader: () => ({ read: () => new Promise((resolve) => {
        if (queue.length > 0) resolve({ value: encoder.encode(queue.shift() ?? ''), done: false });
        else waiter = resolve as typeof waiter;
      }) }) },
    } as unknown as Response,
    push(text: string) {
      if (waiter) { const resolve = waiter; waiter = null; resolve({ value: encoder.encode(text), done: false }); }
      else queue.push(text);
    },
  };
}
interface FakeServer {
  fetch: (url: string, init?: RequestInit) => Promise<Response>;
  calls: string[];
  approvals: ApprovalListItem[];
  approved: string[];
  down: boolean;
  emit: (frame: Record<string, unknown>) => void;
}
function createFakeServer(): FakeServer {
  const sse = createSseStream();
  const server: FakeServer = {
    calls: [], approvals: [], approved: [], down: false,
    emit: (frame) => sse.push(`event: ${String(frame.type)}\ndata: ${JSON.stringify(frame)}\n\n`),
    async fetch(url, init) {
      const { pathname, searchParams } = new URL(url);
      server.calls.push(`${pathname}${searchParams.toString() ? `?${searchParams}` : ''}`);
      if (server.down) throw new Error('network down');
      const method = init?.method ?? 'GET';
      if (pathname === '/api/v1/events') return sse.response;
      if (pathname === '/api/v1/auth/session') return ok({ username: 'ada', role: 'admin', expires_at: NOW + 3_600_000 });
      if (pathname === '/api/v1/auth/logout') return ok({ logged_out: true });
      if (pathname === '/api/v1/accounts') return ok({ accounts: [ACCOUNT], total: 1 });
      if (pathname === '/api/v1/preferences') return ok({ locale: 'zh-CN' });
      if (pathname === '/api/v1/system/status') {
        return ok({ status: 'ok', database: { status: 'ok', journal_mode: 'wal' }, alloc_mb: 8, sys_mb: 20, master_key_unbacked_up: false });
      }
      if (pathname === '/api/v1/messages/batch-action') return ok({ applied: true, action: 'mark_read' });
      if (pathname === '/api/v1/messages') {
        const rows = searchParams.get('category') ? MESSAGES.filter((row) => row.id === 'm2') : MESSAGES;
        return ok({ messages: rows, next_cursor: '', total: rows.length });
      }
      if (pathname.startsWith('/api/v1/threads/')) {
        const threadId = decodeURIComponent(pathname.slice('/api/v1/threads/'.length));
        const message = MESSAGES.find((row) => row.thread_id === threadId) ?? MESSAGES[1];
        return ok({ thread: { thread_id: threadId, messages: [{ message, body_plain: `您好，本次登录验证码是 ${OTP_CODE}，10 分钟内有效。`, body_html: XSS_HTML, attachments: [] }] } });
      }
      if (pathname === '/api/v1/approvals' && method === 'GET') return ok({ approvals: server.approvals });
      if (pathname === '/api/v1/approvals/ap1') return ok(APPROVAL_DETAIL);
      if (pathname === '/api/v1/approvals/ap1/approve') {
        server.approved.push('ap1');
        return ok({ ...APPROVAL, status: 'approved_sent', reviewed_at: NOW });
      }
      if (pathname === '/api/v1/agent-tokens' && method === 'GET') return ok({ tokens: [] });
      if (pathname === '/api/v1/agent-tokens' && method === 'POST') return ok({ ...TOKEN, token: PLAINTEXT });
      return fail(404, 'NOT_FOUND');
    },
  };
  return server;
}
describe('M9-T17 控制台全链路', () => {
  const intervals: (() => void)[] = [];
  const realSetInterval = globalThis.setInterval;
  let server: FakeServer;
  beforeEach(() => {
    intervals.length = 0;
    webviews.length = 0;
    jest.clearAllMocks();
    // RN 的 jest mock 把 AppState.currentState 换成了 jest.fn()；前台订阅只在 active 时启动。
    (AppState as unknown as { currentState: string }).currentState = 'active';
    server = createFakeServer();
    fetchState.handler = server.fetch;
    // 记住 30 秒的待审批轮询回调，用例里手动触发一次，不必真等半分钟。
    jest.spyOn(globalThis, 'setInterval').mockImplementation(((fn: () => void, ms?: number) => {
      if (ms === PENDING_POLL_MS) intervals.push(fn);
      return realSetInterval(fn, ms);
    }) as typeof globalThis.setInterval);
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });
  it('启动恢复 → 筛选 → 读信 → SSE 角标 → 审批 → 令牌', async () => {
    secureStore.clear();
    await AsyncStorage.clear();
    secureStore.set(SESSION_STORAGE_KEY, JSON.stringify({
      serverUrl: SERVER, accessToken: 'at-1', refreshToken: 'rt-1', username: 'ada',
    }));
    const view = await render(<App />);
    await view.findByTestId('mailbox-home-screen'); await fireEvent.press(await view.findByTestId('home-quick-all'));
    expect(await view.findByTestId('inbox-screen')).toBeTruthy(); expect(await view.findByTestId('message-row-m1')).toBeTruthy();
    expect(view.queryByTestId('login-submit')).toBeNull();
    // 2 统一收件箱智能分类：验证码走独立快捷入口，不重复出现在分类栏。
    await fireEvent.press(view.getByRole('button', { name: t('mail.smart.important') }));
    expect(await view.findByTestId('message-row-m2')).toBeTruthy();
    await waitFor(() => expect(view.queryByTestId('message-row-m1')).toBeNull());
    expect(server.calls.some((call) => call.startsWith('/api/v1/messages?') && call.includes('category=important'))).toBe(true);
    // 3 打开会话：正文消毒后才进 WebView（脚本与内联事件被清掉），验证码一键复制。
    await fireEvent.press(view.getByTestId('message-row-m2'));
    expect(await view.findByTestId('thread-detail')).toBeTruthy();
    await waitFor(() => expect(webviews.length).toBeGreaterThan(0));
    const html = String((webviews.at(-1)?.source as { html?: string } | undefined)?.html ?? '');
    expect(html).toContain('Content-Security-Policy');
    expect(html).toContain(OTP_CODE);
    // 邮件里的 <script>/onerror 全被清掉；剩下的 <script nonce> 是消毒器自带的量高脚本。
    expect(html).not.toContain('alert(');
    expect(html).not.toContain('onerror');
    expect(html).not.toMatch(/javascript:/i);
    await fireEvent.press(view.getByTestId('otp-code-banner'));
    await waitFor(() => expect(clipboard.setStringAsync).toHaveBeenCalledWith(OTP_CODE));
    await fireEvent.press(view.getByTestId('inbox-back')); await fireEvent.press(view.getByTestId('inbox-back'));
    // 4 SSE approval.pending：弹提示，待审批角标 +1（轮询兜底那一跳）。
    await act(async () => { clearSnackbars(); });
    server.approvals = [APPROVAL];
    await act(async () => {
      server.emit({ type: 'approval.pending', user_id: 'u1', data: { approval_id: 'ap1' }, at: new Date(NOW).toISOString() });
    });
    await act(async () => {
      intervals.forEach((tick) => tick());
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(view.getByTestId('nav-badge-approvals', { includeHiddenElements: true })).toHaveTextContent('1');
    expect(await view.findByText('有 1 封 AI 待确认发信')).toBeTruthy();
    // 5 进审批页：未读全文直接点批准被拦下，不产生任何发信请求。
    await fireEvent.press(view.getByRole('tab', { name: new RegExp(`^${t('nav.approvals')}`) }));
    expect(await view.findByTestId('approval-card-ap1')).toBeTruthy();
    await fireEvent.press(view.getByTestId('approval-approve'));
    expect(await view.findByTestId('approval-hint')).toHaveTextContent(/我已阅读/);
    expect(server.approved).toEqual([]);
    // 6 展开全文 → 勾选已读 → 批准 → 二次确认后才真正提交。
    expect(await view.findByTestId('approval-read-confirm')).toBeTruthy();
    await fireEvent.press(view.getByTestId('approval-read-confirm'));
    await fireEvent.press(view.getByTestId('approval-approve'));
    expect(await view.findByTestId('approval-confirm-dialog')).toBeTruthy();
    expect(server.approved).toEqual([]);
    await fireEvent.press(view.getByTestId('approval-confirm-ok'));
    await waitFor(() => expect(server.approved).toEqual(['ap1']));
    // 7 创建 AI 令牌：一次性明文只在创建后出现，可一键复制。
    await fireEvent.press(view.getByRole('tab', { name: t('mobile.nav.me') }));
    await waitFor(() => expect(view.getByTestId('settings-screen')).toBeTruthy());
    await fireEvent.press(await view.findByTestId('settings-section-tokens'));
    await fireEvent.press(await view.findByTestId('tokens-create'));
    await fireEvent.changeText(await view.findByTestId('create-token-name'), '助手令牌');
    await fireEvent.press(view.getByTestId('permission-read'));
    await fireEvent.press(view.getByTestId('create-token-submit'));
    expect(await view.findByTestId('token-created-dialog')).toBeTruthy();
    expect(view.getByTestId('token-plaintext')).toHaveTextContent(PLAINTEXT);
    await fireEvent.press(view.getByTestId('copy-token'));
    await waitFor(() => expect(clipboard.setStringAsync).toHaveBeenCalledWith(PLAINTEXT));
    await fireEvent.press(view.getByTestId('token-close'));
    await fireEvent.press(await view.findByTestId('token-close-confirm'));
    // 8 会话与信件落到磁盘缓存（节流 1s 写一次，等它真的写进 messages 再收工）。
    await waitFor(async () => {
      const keys = await AsyncStorage.getAllKeys();
      const key = keys.find((item) => item.startsWith(`${MAIL_CACHE_KEY_PREFIX}:`));
      expect(key).toBeTruthy();
      expect(await AsyncStorage.getItem(key as string)).toContain('"messages"');
    }, { timeout: 8000 });
    view.unmount();
  });
  it('断网冷启动读缓存 → 登出擦干净', async () => {
    server.down = true;
    useAuthStore.setState({ phase: 'checking', client: null }); // 模拟新进程，保留上一轮的磁盘缓存。
    const cold = await render(<App />);
    await cold.findByTestId('mailbox-home-screen', {}, { timeout: 10_000 }); await fireEvent.press(await cold.findByTestId('home-quick-all'));
    expect(await cold.findByTestId('inbox-screen', {}, { timeout: 10_000 })).toBeTruthy();
    expect(useAuthStore.getState().offline).toBe(true);
    expect(await cold.findByTestId('message-row-m1')).toBeTruthy();
    // 9 登出：SecureStore 与 AsyncStorage 都不许留下会话或缓存。
    await fireEvent.press(cold.getByTestId('inbox-back')); await fireEvent.press(cold.getByRole('tab', { name: t('mobile.nav.me') }));
    await fireEvent.press(await cold.findByTestId('logout-local'));
    expect(await cold.findByTestId('login-submit')).toBeTruthy();
    await waitFor(() => expect(secureStore.get(SESSION_STORAGE_KEY)).toBeUndefined());
    const keys = await AsyncStorage.getAllKeys();
    expect(keys.filter((key) => key.startsWith(MAIL_CACHE_KEY_PREFIX))).toEqual([]);
  });
});
