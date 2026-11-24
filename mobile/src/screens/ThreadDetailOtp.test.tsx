/**
 * 读信页验证码卡片防误判回归（M9-FX5）。
 *
 * 从 `ThreadDetailScreen.test.tsx` 拆出来单独一组：卡片只允许在「主题或正文命中中英文验证码
 * 关键词，且 4–8 位数字在关键词近邻」时出现；分类是 `otp` 但严格提取不出码时只显示一行普通
 * 提示，绝不渲染空码复制卡片，更不把订单号/日期/快递单号当验证码大字曝光。
 * 断言不打印邮件正文与验证码以外的私密内容（AGENTS.md 铁律 6）。
 */
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import type { MessageDetail, UnifoldClient } from '@unifold/shared';

import { clearSnackbars, SnackbarHost } from '../components/SnackbarHost';
import { setMobileLocale } from '../i18n/mobileI18n';
import { m3Light, m3Dark } from '../theme/m3Tokens';
import { ThemeContext, type ThemeContextValue } from '../theme/ThemeProvider';
import { light } from '../theme/tokens';
import { ThreadDetailScreen } from './ThreadDetailScreen';

jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);
jest.mock('lucide-react-native', () => {
  const icons = ['Archive', 'ArrowLeft', 'ChevronDown', 'ChevronUp', 'Copy', 'Forward', 'KeyRound', 'Languages', 'Mail', 'MoreHorizontal', 'Reply', 'ReplyAll', 'Star', 'Tag', 'Trash2'];
  return Object.fromEntries(icons.map((name) => [name, () => null]));
});
jest.mock('react-native-webview', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  const RN = jest.requireActual<typeof import('react-native')>('react-native');
  return { WebView: (props: Record<string, unknown>) => React.createElement(RN.View, props) };
});
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(async () => true) }));
jest.mock('expo-sharing', () => ({ isAvailableAsync: jest.fn(async () => true), shareAsync: jest.fn(async () => undefined) }));
jest.mock('expo-file-system/legacy', () => ({
  cacheDirectory: 'file:///cache/',
  makeDirectoryAsync: jest.fn(async () => undefined),
  createDownloadResumable: jest.fn(() => ({ downloadAsync: jest.fn(async () => ({ uri: 'file:///cache/x' })) })),
}));
jest.mock('../auth/secureSession', () => ({
  loadStoredSession: jest.fn(async () => ({ serverUrl: 'https://mail.example.test', username: 'ada', accessToken: 'tok-123', refreshToken: 'r' })),
}));

const Clipboard = jest.requireMock<{ setStringAsync: jest.Mock }>('expo-clipboard');

setMobileLocale('zh-CN');

const THEME: ThemeContextValue = { mode: 'light', scheme: 'light', colors: light, m3Colors: m3Light, reduceMotion: false, setMode: () => {} };

function makeDetail(bodyPlain: string, subject: string): MessageDetail {
  return {
    message: {
      id: 'm-otp',
      account_id: 'acc1',
      thread_id: 't-otp',
      subject,
      from_name: 'Ada',
      from_address: 'ada@example.test',
      to_json: '',
      cc_json: '',
      bcc_json: '',
      snippet: '',
      is_read: true,
      is_starred: false,
      is_answered: false,
      is_draft: false,
      has_attachments: false,
      attachment_names: '',
      size_bytes: 0,
      sent_at: 1_700_000_000,
      received_at: 1_700_000_000,
      folder_id: 'f-inbox',
    } as MessageDetail['message'],
    body_html: '',
    body_plain: bodyPlain,
    attachments: [],
  };
}

function makeClient(messages: MessageDetail[]): UnifoldClient {
  return {
    getThread: jest.fn(async () => ({ messages })),
    listAccounts: jest.fn(async () => ({ accounts: [{ id: 'acc1', email_address: 'test@example.test' }] })),
    listFolders: jest.fn(async () => ({ folders: [{ id: 'f-inbox', account_id: 'acc1', role: 'inbox' }] })),
    batchAction: jest.fn(async () => ({ updated: 1 })),
    recategorizeMessage: jest.fn(async () => ({ message_id: 'm-otp', target: 'junk', moved: true })),
    attachmentDownloadUrl: jest.fn((id: string) => `https://mail.example.test/api/v1/attachments/${id}/download`),
  } as unknown as UnifoldClient;
}

async function renderThread(messages: MessageDetail[], category?: 'otp') {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <ThemeContext.Provider value={THEME}>
      <QueryClientProvider client={queryClient}>
        <ThreadDetailScreen threadId="t-otp" client={makeClient(messages)} category={category} />
        <SnackbarHost />
      </QueryClientProvider>
    </ThemeContext.Provider>,
  );
}

beforeEach(() => {
  clearSnackbars();
  jest.clearAllMocks();
});

describe('ThreadDetailScreen：验证码卡片只在严格命中时出现', () => {
  it('主题命中关键词、正文给数字时一起判定并显示卡片', async () => {
    const view = await renderThread([makeDetail('482913 有效，请在 5 分钟内输入。', '登录验证码')]);
    await waitFor(() => expect(view.getByTestId('otp-code-banner')).toBeTruthy());
    expect(view.getByText('482913')).toBeTruthy();
    await fireEvent.press(view.getByTestId('otp-code-banner'));
    await waitFor(() => expect(Clipboard.setStringAsync).toHaveBeenCalledWith('482913'));
  });

  it('分类是 otp 但只有订单号/日期/快递单号时，不显示卡片也不展示这些数字', async () => {
    const view = await renderThread(
      [makeDetail('订单号 482913，已于 2026-05-01 发出，快递单号 771234。', '订单已发货')],
      'otp',
    );
    await waitFor(() => expect(view.getByText('手动复制验证码')).toBeTruthy());
    expect(view.queryByTestId('otp-code-banner')).toBeNull();
    expect(view.queryByText('482913')).toBeNull();
    expect(view.queryByText('771234')).toBeNull();
    expect(Clipboard.setStringAsync).not.toHaveBeenCalled();
  });

  it('既不是 otp 分类也没有关键词时，连提示都不出现', async () => {
    const view = await renderThread([makeDetail('订单号 482913 已发货。', '订单已发货')]);
    await waitFor(() => expect(view.getByText('订单号 482913 已发货。')).toBeTruthy());
    expect(view.queryByTestId('otp-code-banner')).toBeNull();
    expect(view.queryByText('手动复制验证码')).toBeNull();
  });

  it('关键词与数字距离过远时同样不出卡片', async () => {
    const view = await renderThread([makeDetail(`验证码已发送。${'x'.repeat(80)}订单号 482913`, '登录验证')], 'otp');
    await waitFor(() => expect(view.getByText('手动复制验证码')).toBeTruthy());
    expect(view.queryByTestId('otp-code-banner')).toBeNull();
    expect(view.queryByText('482913')).toBeNull();
  });
});
