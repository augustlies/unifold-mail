/**
 * 收件箱点行进阅读页回归（M9-FIX）：窄屏把 `ThreadDetail` 压栈并带上当前分类，
 * 宽屏（≥840dp）在右侧主从窗格里内嵌阅读页、高亮选中行，系统返回键先清空选中。
 *
 * 全部走注入的内存假客户端：不连网、不碰 IMAP/SMTP，也不打印任何凭据。
 */
import { BackHandler, Dimensions, StyleSheet } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import type { Account, MessageSummary, UnifoldClient } from '@unifold/shared';

import { SnackbarHost, clearSnackbars } from '../components/SnackbarHost';
import { setMobileLocale } from '../i18n/mobileI18n';
import { ThemeContext, type ThemeContextValue } from '../theme/ThemeProvider';
import { light, MIN_TOUCH_SIZE, space } from '../theme/tokens';
import { InboxScreen } from './InboxScreen';

jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);
jest.mock('lucide-react-native', () => {
  const icons = ['Archive', 'ArrowLeft', 'ChevronDown', 'ChevronUp', 'Copy', 'Download', 'FileText', 'Forward', 'Inbox', 'KeyRound', 'Mail', 'MailOpen', 'Paperclip', 'Pencil', 'Reply', 'ReplyAll', 'Search', 'Send', 'ShieldAlert', 'Star', 'Tag', 'Trash2', 'X'];
  return Object.fromEntries(icons.map((name) => [name, () => null]));
});
// 阅读页会连带载入原生 WebView / 剪贴板 / 分享面板 / 文件系统，jest 里没有原生模块，换成假实现。
jest.mock('react-native-webview', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  const RN = jest.requireActual<typeof import('react-native')>('react-native');
  return { WebView: (props: Record<string, unknown>) => React.createElement(RN.View, props) };
});

setMobileLocale('zh-CN');

const THEME: ThemeContextValue = { mode: 'light', scheme: 'light', colors: light, reduceMotion: false, setMode: () => {} };

const ACCOUNT: Account = {
  id: 'a1', user_id: 'u1', email_address: 'ada@example.test', display_name: '工作邮箱', color: '#2E2963',
  provider_code: 'generic', auth_type: 'password', imap_host: 'imap.example.test', imap_port: 993, imap_security: 'tls',
  imap_username: 'ada@example.test', send_imap_id: false, receive_only: false, smtp_host: 'smtp.example.test',
  smtp_port: 465, smtp_security: 'tls', smtp_username: 'ada@example.test', key_version: 1, sync_days: 30,
  sync_enabled: true, status: 'active', last_error: '', last_synced_at: 0, created_at: 0, updated_at: 0,
};

const MESSAGE: MessageSummary = {
  id: 'm1', user_id: 'u1', account_id: 'a1', folder_id: 'f-inbox', remote_uid: 1, modseq: 1,
  message_id: '<m1@example.test>', x_gm_msgid: '', x_gm_thrid: '', thread_id: 't1', in_reply_to: '',
  references_header: '', subject: '周报：本周进展', from_name: '林晓', from_address: 'lin@example.test',
  to_json: '[]', cc_json: '[]', bcc_json: '[]', reply_to_json: '[]', snippet: '本周完成了收件箱与筛选',
  body_fetched: true, is_read: false, is_starred: false, is_answered: false, is_draft: false,
  has_attachments: false, attachment_names: '', size_bytes: 1024, sent_at: 0, received_at: Date.now() - 120_000,
  created_at: 0, updated_at: 0, locations: [], thread_count: 1,
};

function fakeClient(): UnifoldClient {
  return {
    listAccounts: jest.fn(async () => ({ accounts: [ACCOUNT], total: 1 })),
    listFolders: jest.fn(async () => ({ folders: [], total: 0 })),
    listMessages: jest.fn(async () => ({ messages: [MESSAGE], next_cursor: '', total: 1 })),
    batchAction: jest.fn(async () => ({ applied: 1, action: 'mark_read', count: 1 })),
    getThread: jest.fn(async () => ({ messages: [] })),
  } as unknown as UnifoldClient;
}

async function renderInbox(client: UnifoldClient, props: Partial<Parameters<typeof InboxScreen>[0]> = {}) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(
    <ThemeContext.Provider value={THEME}>
      <QueryClientProvider client={queryClient}>
        <InboxScreen client={client} {...props} />
        <SnackbarHost />
      </QueryClientProvider>
    </ThemeContext.Provider>,
  );
}

beforeEach(() => clearSnackbars());
afterEach(() => jest.restoreAllMocks());

describe('InboxScreen 点行进阅读页', () => {
  it('窄屏把 threadId 与当前分类交给导航压栈', async () => {
    jest.spyOn(Dimensions, 'get').mockReturnValue({ width: 400, height: 800, scale: 2, fontScale: 1 });
    const onOpenThread = jest.fn();
    const view = await renderInbox(fakeClient(), { onOpenThread });
    await waitFor(() => expect(view.getByTestId('message-row-m1')).toBeTruthy());

    await fireEvent.press(view.getByTestId('inbox-filter-important'));
    await waitFor(() => expect(view.getByTestId('inbox-filter-important').props.accessibilityState).toMatchObject({ selected: true }));
    // 换分类会重新拉取列表，行会先消失再回来：等新一页渲染出来再点，避免抢在加载态上。
    await waitFor(() => expect(view.getByTestId('message-row-m1')).toBeTruthy());
    await fireEvent.press(view.getByTestId('message-row-m1'));

    expect(onOpenThread).toHaveBeenCalledWith('t1', 'important');
    expect(view.queryByTestId('thread-detail')).toBeNull();
  });

  it('宽屏在右栏内嵌阅读页、高亮选中行，返回键先清空选中', async () => {
    jest.spyOn(Dimensions, 'get').mockReturnValue({ width: 900, height: 1200, scale: 2, fontScale: 1 });
    const onOpenThread = jest.fn();
    const addListener = jest.spyOn(BackHandler, 'addEventListener');
    const view = await renderInbox(fakeClient(), { onOpenThread, onComposeMessage: jest.fn() });
    await waitFor(() => expect(view.getByTestId('message-row-m1')).toBeTruthy());

    await fireEvent.press(view.getByTestId('message-row-m1'));

    await waitFor(() => expect(view.getByTestId('thread-detail')).toBeTruthy());
    expect(onOpenThread).not.toHaveBeenCalled();
    expect(view.getByTestId('message-row-m1').props.accessibilityState).toMatchObject({ selected: true });
    expect(view.queryByText('从左侧列表选择一封邮件，即可在这里阅读完整对话。')).toBeNull();

    const handler = addListener.mock.calls.at(-1)?.[1] as () => boolean;
    await act(async () => expect(handler()).toBe(true));
    await waitFor(() => expect(view.queryByTestId('thread-detail')).toBeNull());
    expect(view.getByTestId('message-row-m1').props.accessibilityState).toMatchObject({ selected: false });
  });
});

describe('InboxScreen 底部安全区', () => {
  it('宽屏（无底栏）列表末尾与 FAB 都让出系统导航条高度', async () => {
    jest.spyOn(Dimensions, 'get').mockReturnValue({ width: 900, height: 1200, scale: 2, fontScale: 1 });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    const view = await render(
      <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 900, height: 1200 }, insets: { top: 24, bottom: 24, left: 0, right: 0 } }}>
        <ThemeContext.Provider value={THEME}>
          <QueryClientProvider client={queryClient}>
            <InboxScreen client={fakeClient()} />
          </QueryClientProvider>
        </ThemeContext.Provider>
      </SafeAreaProvider>,
    );
    await waitFor(() => expect(view.getByTestId('message-row-m1')).toBeTruthy());

    const list = StyleSheet.flatten(view.getByTestId('inbox-list').props.contentContainerStyle) as { paddingBottom: number };
    expect(list.paddingBottom).toBe(24 + space.xxl + MIN_TOUCH_SIZE);
    const fab = StyleSheet.flatten(view.getByTestId('inbox-compose').props.style) as { bottom: number };
    expect(fab.bottom).toBe(24 + space.lg);
  });
});
