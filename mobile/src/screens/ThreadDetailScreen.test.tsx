/**
 * 对话串阅读页回归（M9-T07b）：多封折叠/展开、验证码一键复制、改分类并记住发件人规则、
 * 附件流式下载后交系统分享面板。
 *
 * 原生能力（剪贴板、文件系统、分享面板、WebView）在 jest 里都不存在，全部换成可断言的假实现：
 * 断言的是「我们交给原生层的参数」（下载 URL、Bearer 头、落盘路径、分享的 MIME），
 * 不涉及真机渲染，也不打印任何令牌或验证码。
 */
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StyleSheet } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { UnifoldApiError, type AttachmentMeta, type MessageDetail, type UnifoldClient } from '@unifold/shared';

import { clearSnackbars, SnackbarHost } from '../components/SnackbarHost';
import { setMobileLocale } from '../i18n/mobileI18n';
import { ThemeContext, type ThemeContextValue } from '../theme/ThemeProvider';
import { dark, light, space } from '../theme/tokens';
import { ThreadDetailScreen } from './ThreadDetailScreen';

jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);
jest.mock('lucide-react-native', () => {
  const icons = ['Archive', 'ArrowLeft', 'ChevronDown', 'ChevronUp', 'Copy', 'Download', 'Forward', 'KeyRound', 'Paperclip', 'Reply', 'ReplyAll', 'Star', 'Tag', 'Trash2'];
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
  createDownloadResumable: jest.fn(() => ({ downloadAsync: jest.fn(async () => ({ uri: 'file:///cache/attachments/发票.pdf' })) })),
}));
jest.mock('../auth/secureSession', () => ({
  loadStoredSession: jest.fn(async () => ({ serverUrl: 'https://mail.example.test', username: 'ada', accessToken: 'tok-123', refreshToken: 'r' })),
}));

const Clipboard = jest.requireMock<{ setStringAsync: jest.Mock }>('expo-clipboard');
const Sharing = jest.requireMock<{ isAvailableAsync: jest.Mock; shareAsync: jest.Mock }>('expo-sharing');
const FileSystem = jest.requireMock<{ makeDirectoryAsync: jest.Mock; createDownloadResumable: jest.Mock }>('expo-file-system/legacy');

setMobileLocale('zh-CN');

const LIGHT: ThemeContextValue = { mode: 'light', scheme: 'light', colors: light, reduceMotion: false, setMode: () => {} };
const DARK: ThemeContextValue = { mode: 'dark', scheme: 'dark', colors: dark, reduceMotion: false, setMode: () => {} };

function makeDetail(id: string, overrides: Partial<MessageDetail> = {}, message: Partial<MessageDetail['message']> = {}): MessageDetail {
  return {
    message: {
      id,
      thread_id: 't1',
      subject: '发票与验证码',
      from_name: 'Ada',
      from_address: 'ada@example.test',
      to_json: '[{"name":"收件人","address":"me@example.test"}]',
      cc_json: '',
      bcc_json: '',
      snippet: `摘要 ${id}`,
      is_read: true,
      is_starred: false,
      is_answered: false,
      is_draft: false,
      has_attachments: false,
      attachment_names: '',
      size_bytes: 1024,
      sent_at: 1_700_000_000,
      received_at: 1_700_000_000,
      folder_id: 'f-inbox',
      ...message,
    } as MessageDetail['message'],
    body_html: '',
    body_plain: `正文 ${id}`,
    attachments: [],
    ...overrides,
  };
}

const ATTACHMENT: AttachmentMeta = {
  id: 'att1',
  user_id: 'u1',
  message_id: 'm3',
  imap_part_id: '2',
  filename: '发票.pdf',
  content_type: 'application/pdf',
  encoding: 'base64',
  size_bytes: 2048,
  content_id: '',
  is_inline: false,
  local_cache_path: '',
  last_accessed_at: null,
  created_at: 0,
};

function makeClient(messages: MessageDetail[], overrides: Partial<UnifoldClient> = {}): UnifoldClient {
  return {
    getThread: jest.fn(async () => ({ messages })),
    batchAction: jest.fn(async () => ({ updated: 1 })),
    recategorizeMessage: jest.fn(async () => ({ message_id: 'm3', target: 'junk', moved: true })),
    attachmentDownloadUrl: jest.fn((id: string) => `https://mail.example.test/api/v1/attachments/${id}/download`),
    ...overrides,
  } as unknown as UnifoldClient;
}

async function renderThread(client: UnifoldClient, theme = LIGHT, props: Partial<Parameters<typeof ThreadDetailScreen>[0]> = {},
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  const view = await render(
    <ThemeContext.Provider value={theme}>
      <QueryClientProvider client={queryClient}>
        <ThreadDetailScreen threadId="t1" client={client} {...props} />
        <SnackbarHost />
      </QueryClientProvider>
    </ThemeContext.Provider>,
  );
  return view;
}

beforeEach(() => {
  clearSnackbars();
  jest.clearAllMocks();
});

describe('ThreadDetailScreen：多封折叠与展开', () => {
  const thread = [makeDetail('m1'), makeDetail('m2'), makeDetail('m3', {}, { is_read: false })];

  it('最新一封默认展开，历史邮件折叠成单行摘要', async () => {
    const view = await renderThread(makeClient(thread));
    await waitFor(() => expect(view.getByText('正文 m3')).toBeTruthy());
    expect(view.getByText('摘要 m1')).toBeTruthy();
    expect(view.queryByText('正文 m1')).toBeNull();
    expect(view.getByText('更早的 2 封历史邮件')).toBeTruthy();
  });

  it('点历史邮件的行头展开、再点收起', async () => {
    const view = await renderThread(makeClient(thread));
    await waitFor(() => expect(view.getByTestId('thread-entry-m1')).toBeTruthy());
    await fireEvent.press(view.getByTestId('thread-entry-m1'));
    await waitFor(() => expect(view.getByText('正文 m1')).toBeTruthy());
    expect(view.getByTestId('thread-entry-m1').props.accessibilityLabel).toBe('收起 Ada 的邮件');
    await fireEvent.press(view.getByTestId('thread-entry-m1'));
    await waitFor(() => expect(view.queryByText('正文 m1')).toBeNull());
  });

  it('打开即把未读标为已读，且每封只发一次', async () => {
    const client = makeClient(thread);
    const view = await renderThread(client);
    await waitFor(() => expect(client.batchAction).toHaveBeenCalledWith(['m3'], 'mark_read'));
    await fireEvent.press(view.getByTestId('thread-entry-m1'));
    await waitFor(() => expect(view.getByText('正文 m1')).toBeTruthy());
    expect(client.batchAction).toHaveBeenCalledTimes(1);
  });

  it('深色主题下同样渲染（不写死浅色）', async () => {
    const view = await renderThread(makeClient(thread), DARK);
    await waitFor(() => expect(view.getByText('正文 m3')).toBeTruthy());
    // 深色下根容器用深色背景令牌，而不是写死浅色。
    expect(StyleSheet.flatten(view.getByTestId('thread-detail').props.style).backgroundColor).toBe(dark.background);
  });
});

describe('ThreadDetailScreen：验证码一键复制', () => {
  const otp = [makeDetail('m9', { body_plain: '您的验证码是 482913，5 分钟内有效。', body_html: '' }, { is_read: false, subject: '登录验证' })];

  it('正文里认出验证码就显示卡片，点整卡复制并弹 Snackbar', async () => {
    const view = await renderThread(makeClient(otp));
    await waitFor(() => expect(view.getByTestId('otp-code-banner')).toBeTruthy());
    expect(view.getByText('482913')).toBeTruthy();
    await fireEvent.press(view.getByTestId('otp-code-banner'));
    await waitFor(() => expect(Clipboard.setStringAsync).toHaveBeenCalledWith('482913'));
    await waitFor(() => expect(view.getByText('验证码已复制')).toBeTruthy());
  });

  it('分类是 otp 但正文没认出数字时，卡片只提示手动复制且不可点', async () => {
    const view = await renderThread(makeClient([makeDetail('m9', { body_plain: '请在网页上查看验证码。' })]), LIGHT, { category: 'otp' });
    await waitFor(() => expect(view.getByTestId('otp-code-banner')).toBeTruthy());
    expect(view.getByTestId('otp-code-banner').props.accessibilityState.disabled).toBe(true);
    await fireEvent.press(view.getByTestId('otp-code-banner'));
    expect(Clipboard.setStringAsync).not.toHaveBeenCalled();
  });
});

describe('ThreadDetailScreen：底部安全区与开关配色', () => {
  const thread = [makeDetail('m3', {}, { is_read: false })];

  it('正文滚动区末尾让出系统导航条高度', async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const view = await render(
      <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 400, height: 800 }, insets: { top: 24, bottom: 24, left: 0, right: 0 } }}>
        <ThemeContext.Provider value={LIGHT}>
          <QueryClientProvider client={queryClient}>
            <ThreadDetailScreen threadId="t1" client={makeClient(thread)} />
          </QueryClientProvider>
        </ThemeContext.Provider>
      </SafeAreaProvider>,
    );
    await waitFor(() => expect(view.getByTestId('thread-scroll')).toBeTruthy());
    const style = StyleSheet.flatten(view.getByTestId('thread-scroll').props.contentContainerStyle) as { paddingBottom: number };
    expect(style.paddingBottom).toBe(space.xl + 24);
  });

  it('深色下「总是这样处理」关闭态拇指用弱文字色，不再与轨道同色', async () => {
    const view = await renderThread(makeClient(thread), DARK);
    await fireEvent.press(view.getByTestId('thread-recategorize'));
    await waitFor(() => expect(view.getByTestId('recategorize-remember')).toBeTruthy());
    expect(view.getByTestId('recategorize-remember').props.thumbTintColor).toBe(dark.textMuted);
    expect(view.getByTestId('recategorize-remember').props.trackColorForFalse).toBe(dark.inputBorder);
    await fireEvent(view.getByTestId('recategorize-remember'), 'valueChange', true);
    expect(view.getByTestId('recategorize-remember').props.thumbTintColor).toBe(dark.onAccent);
  });
});

describe('ThreadDetailScreen：改分类与记住发件人规则', () => {
  const thread = [makeDetail('m3', {}, { is_read: false })];

  it('勾选「以后都这样分」后把 remember 一起发给后端', async () => {
    const client = makeClient(thread);
    const view = await renderThread(client);
    await fireEvent.press(view.getByTestId('thread-recategorize'));
    await waitFor(() => expect(view.getByTestId('recategorize-sheet')).toBeTruthy());
    await fireEvent(view.getByTestId('recategorize-remember'), 'valueChange', true);
    await fireEvent.press(view.getByTestId('recategorize-junk'));
    await waitFor(() => expect(client.recategorizeMessage).toHaveBeenCalledWith('m3', { target: 'junk', remember: true }));
    await waitFor(() => expect(view.getByText('已改为「垃圾邮件」')).toBeTruthy());
  });

  it('邮箱没有垃圾邮件文件夹时提示原因而不是静默失败', async () => {
    const client = makeClient(thread, {
      recategorizeMessage: jest.fn(async () => {
        throw new UnifoldApiError('NO_JUNK_FOLDER', 'no junk folder', 409);
      }),
    });
    const view = await renderThread(client);
    await fireEvent.press(view.getByTestId('thread-recategorize'));
    await waitFor(() => expect(view.getByTestId('recategorize-sheet')).toBeTruthy());
    await fireEvent.press(view.getByTestId('recategorize-junk'));
    await waitFor(() => expect(view.getByText('这个邮箱在服务器上没有垃圾邮件文件夹')).toBeTruthy());
  });
});

describe('ThreadDetailScreen：附件流式下载与分享', () => {
  const thread = [makeDetail('m3', { attachments: [ATTACHMENT] }, { is_read: false, has_attachments: true })];

  it('带 Bearer 头流式下载到缓存目录，落盘后交系统分享面板', async () => {
    const client = makeClient(thread);
    const view = await renderThread(client);
    await waitFor(() => expect(view.getByTestId('attachment-att1')).toBeTruthy());
    expect(view.getByText('2.0 KB · application/pdf')).toBeTruthy();
    await fireEvent.press(view.getByTestId('attachment-att1'));
    await waitFor(() => expect(FileSystem.createDownloadResumable).toHaveBeenCalledTimes(1));
    const [url, target, options] = FileSystem.createDownloadResumable.mock.calls[0] as [string, string, { headers: Record<string, string> }];
    expect(url).toBe('https://mail.example.test/api/v1/attachments/att1/download');
    expect(target).toBe('file:///cache/attachments/att1/发票.pdf');
    expect(options.headers).toEqual({ Authorization: 'Bearer tok-123' });
    await waitFor(() => expect(Sharing.shareAsync).toHaveBeenCalledWith('file:///cache/attachments/发票.pdf', { mimeType: 'application/pdf', dialogTitle: '发票.pdf' }));
  });

  it('设备没有分享面板时提示，而不是假装成功', async () => {
    Sharing.isAvailableAsync.mockResolvedValueOnce(false);
    const view = await renderThread(makeClient(thread));
    await waitFor(() => expect(view.getByTestId('attachment-att1')).toBeTruthy());
    await fireEvent.press(view.getByTestId('attachment-att1'));
    await waitFor(() => expect(view.getByText('这台设备没有可用的分享面板')).toBeTruthy());
    expect(Sharing.shareAsync).not.toHaveBeenCalled();
  });
});

describe('ThreadDetailScreen：回复 / 全部回复 / 转发入口', () => {
  const thread = [makeDetail('m1'), makeDetail('m3')];

  it('三个入口都把最新一封的 id 与模式交给写信页', async () => {
    const onCompose = jest.fn();
    const view = await renderThread(makeClient(thread), LIGHT, { onCompose });
    await waitFor(() => expect(view.getByText('正文 m3')).toBeTruthy());
    await fireEvent.press(view.getByTestId('thread-reply'));
    await fireEvent.press(view.getByTestId('thread-reply-all'));
    await fireEvent.press(view.getByTestId('thread-forward'));
    expect(onCompose.mock.calls).toEqual([['reply', 'm3'], ['replyAll', 'm3'], ['forward', 'm3']]);
  });

  it('没接写信页时仍提示后续版本接入', async () => {
    const view = await renderThread(makeClient(thread));
    await waitFor(() => expect(view.getByText('正文 m3')).toBeTruthy());
    await fireEvent.press(view.getByTestId('thread-reply'));
    await waitFor(() => expect(view.getByText('回复界面将在后续版本接入。')).toBeTruthy());
  });
});

describe('ThreadDetailScreen：离线时快捷动作置灰（M9-FIX4）', () => {
  const thread = [makeDetail('m3', {}, { is_read: false })];
  const ACTIONS = ['thread-reply', 'thread-reply-all', 'thread-forward', 'thread-recategorize', 'thread-archive', 'thread-trash'];

  afterEach(async () => { await act(() => onlineManager.setOnline(true)); });

  it('离线时 6 个按钮都禁用、38% 不透明度，点按不触发任何动作', async () => {
    await act(() => onlineManager.setOnline(false));
    const client = makeClient(thread);
    const onCompose = jest.fn();
    // 真机离线时正文来自已落盘的缓存；这里用 networkMode: 'always' 模拟「缓存已在内存」。
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, networkMode: 'always' } } });
    const view = await renderThread(client, LIGHT, { onCompose }, queryClient);
    await waitFor(() => expect(view.getByText('正文 m3')).toBeTruthy());
    for (const id of ACTIONS) {
      const button = view.getByTestId(id);
      expect(button.props.accessibilityState.disabled).toBe(true);
      expect(StyleSheet.flatten(button.props.style).opacity).toBe(0.38);
      await fireEvent.press(button);
    }
    const starButton = view.getByTestId('thread-star');
    expect(starButton.props.accessibilityState.disabled).toBe(true);
    expect(StyleSheet.flatten(starButton.props.style).opacity).toBe(0.38);
    await fireEvent.press(starButton);
    expect(client.batchAction).not.toHaveBeenCalledWith(['m3'], 'star');
    expect(client.batchAction).not.toHaveBeenCalledWith(['m3'], 'unstar');
    expect(view.getByTestId('thread-back')).toBeTruthy();
    expect(onCompose).not.toHaveBeenCalled();
    expect(client.batchAction).not.toHaveBeenCalledWith(['m3'], 'archive');
    expect(client.batchAction).not.toHaveBeenCalledWith(['m3'], 'trash');
    expect(client.recategorizeMessage).not.toHaveBeenCalled();
    expect(view.queryByTestId('recategorize-sheet')).toBeNull();
    // 正文阅读与历史折叠不受影响。
    expect(view.getByTestId('thread-scroll')).toBeTruthy();
  });

  it('恢复联网后 6 个按钮自动恢复可点', async () => {
    await act(() => onlineManager.setOnline(false));
    const onCompose = jest.fn();
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, networkMode: 'always' } } });
    const view = await renderThread(makeClient(thread), LIGHT, { onCompose }, queryClient);
    await waitFor(() => expect(view.getByTestId('thread-reply').props.accessibilityState.disabled).toBe(true));
    await act(() => onlineManager.setOnline(true));
    await waitFor(() => expect(view.getByTestId('thread-reply').props.accessibilityState.disabled).toBe(false));
    for (const id of ACTIONS) expect(view.getByTestId(id).props.accessibilityState.disabled).toBe(false);
    expect(view.getByTestId('thread-star').props.accessibilityState.disabled).toBe(false);
    await fireEvent.press(view.getByTestId('thread-reply'));
    expect(onCompose).toHaveBeenCalledWith('reply', 'm3');
  });
});
