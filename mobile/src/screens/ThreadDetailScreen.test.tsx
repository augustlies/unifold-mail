/** ThreadDetailScreen regression tests, including attachment streaming and native sharing. */
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StyleSheet } from 'react-native';
import { UnifoldApiError, type UnifoldClient } from '@unifold/shared';
import { useAuthStore } from '../auth/authStore';
import { ThemeContext } from '../theme/ThemeProvider';
import { dark, space } from '../theme/tokens';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ThreadDetailScreen } from './ThreadDetailScreen';
import { ATTACHMENT, DARK, LIGHT, makeClient, makeDetail, mockAttachmentFiles, mockAttachmentMarkers, originalAuthState, renderThread as renderScreen, resetThreadFixtures } from './threadDetailTestFixtures';

jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);
jest.mock('lucide-react-native', () => {
  const icons = ['Archive', 'ArrowLeft', 'CheckCircle2', 'ChevronDown', 'ChevronUp', 'Copy', 'Download', 'Forward', 'KeyRound', 'Languages', 'Mail', 'MoreHorizontal', 'Paperclip', 'Reply', 'ReplyAll', 'Star', 'Tag', 'Trash2'];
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
  getInfoAsync: jest.fn(async (path: string) => mockAttachmentFiles.get(path) ?? { exists: false, isDirectory: false, size: 0 }),
  deleteAsync: jest.fn(async (path: string) => { mockAttachmentFiles.delete(path); mockAttachmentMarkers.delete(path); }),
  readAsStringAsync: jest.fn(async (path: string) => { const value = mockAttachmentMarkers.get(path); if (value === undefined) throw new Error('missing marker'); return value; }),
  writeAsStringAsync: jest.fn(async (path: string, value: string) => { mockAttachmentMarkers.set(path, value); }),
  moveAsync: jest.fn(async ({ from, to }: { from: string; to: string }) => {
    const info = mockAttachmentFiles.get(from);
    if (info) mockAttachmentFiles.set(to, info);
    mockAttachmentFiles.delete(from);
  }),
  createDownloadResumable: jest.fn((_url: string, target: string) => ({
    downloadAsync: jest.fn(async () => { mockAttachmentFiles.set(target, { exists: true, isDirectory: false, size: 2048 }); return { uri: target, status: 200, headers: { 'Content-Length': '2048' } }; }),
    cancelAsync: jest.fn(async () => undefined),
  })),
}));
jest.mock('../auth/secureSession', () => ({ loadStoredSession: jest.fn(async () => ({ serverUrl: 'https://mail.example.test', username: 'ada', accessToken: 'tok-123', refreshToken: 'r' })) }));
const Clipboard = jest.requireMock<{ setStringAsync: jest.Mock }>('expo-clipboard');
const Sharing = jest.requireMock<{ isAvailableAsync: jest.Mock; shareAsync: jest.Mock }>('expo-sharing');
const FileSystem = jest.requireMock<{ makeDirectoryAsync: jest.Mock; createDownloadResumable: jest.Mock; deleteAsync: jest.Mock }>('expo-file-system/legacy');
const renderThread = (client: UnifoldClient, theme = LIGHT, props: Record<string, unknown> = {}, queryClient?: QueryClient) =>
  renderScreen(ThreadDetailScreen, client, theme, props, queryClient);

beforeEach(resetThreadFixtures);
afterEach(() => { useAuthStore.setState(originalAuthState, true); });

describe('ThreadDetailScreen：历史折叠与主题', () => {
  const thread = [makeDetail('m1'), makeDetail('m2'), makeDetail('m3', {}, { is_read: false })];
  it('默认折叠已读历史、展开最新未读，点击历史卡可展开；完整显示主题', async () => {
    const view = await renderThread(makeClient(thread));
    await waitFor(() => expect(view.getByText('正文 m3')).toBeTruthy());
    expect(view.queryByTestId('thread-entry-collapsed-m1')).toBeTruthy();
    expect(view.queryByTestId('thread-entry-collapsed-m2')).toBeTruthy();
    expect(view.getByText('发票与验证码')).toBeTruthy();
    await fireEvent.press(view.getByTestId('thread-entry-collapsed-m1'));
    expect(view.getByText('正文 m1')).toBeTruthy();
  });
  it('打开即把未读标为已读，且每封只发一次', async () => {
    const client = makeClient(thread);
    const view = await renderThread(client);
    await waitFor(() => expect(client.batchAction).toHaveBeenCalledWith(['m3'], 'mark_read'));
    await fireEvent.press(view.getByTestId('thread-entry-collapsed-m1'));
    await waitFor(() => expect(view.getByText('正文 m1')).toBeTruthy());
    expect(client.batchAction).toHaveBeenCalledTimes(1);
  });
  it('深色主题下同样渲染（不写死浅色）', async () => {
    const view = await renderThread(makeClient(thread), DARK);
    await waitFor(() => expect(view.getByText('正文 m3')).toBeTruthy());
    expect(StyleSheet.flatten(view.getByTestId('thread-detail').props.style).backgroundColor).toBe(dark.background);
  });
});

describe('ThreadDetailScreen：验证码一键复制', () => {
  it('正文里认出验证码就显示卡片，点整卡复制并弹 Snackbar', async () => {
    const view = await renderThread(makeClient([makeDetail('m9', { body_plain: '您的验证码是 482913，5 分钟内有效。', body_html: '' }, { is_read: false, subject: '登录验证' })]));
    await waitFor(() => expect(view.getByTestId('otp-code-banner')).toBeTruthy());
    await fireEvent.press(view.getByTestId('otp-code-banner'));
    await waitFor(() => expect(Clipboard.setStringAsync).toHaveBeenCalledWith('482913'));
    expect(view.getByText('验证码已复制')).toBeTruthy();
  });
  it('分类为 otp 但正文没有数字时只显示手动复制提示', async () => {
    const view = await renderThread(makeClient([makeDetail('manual', { body_plain: '请在网页上查看验证码。' })]), LIGHT, { category: 'otp' });
    await waitFor(() => expect(view.getByText('手动复制验证码')).toBeTruthy());
    expect(view.queryByTestId('otp-code-banner')).toBeNull();
    expect(Clipboard.setStringAsync).not.toHaveBeenCalled();
  });
});

describe('ThreadDetailScreen：底部安全区与开关配色', () => {
  it('包含底部安全区，窄屏下不遮挡正文', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const view = await render(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 400, height: 800 }, insets: { top: 24, bottom: 24, left: 0, right: 0 } }}>
      <ThemeContext.Provider value={LIGHT}><QueryClientProvider client={client}><ThreadDetailScreen threadId="t1" client={makeClient([makeDetail('m3')])} /></QueryClientProvider></ThemeContext.Provider>
    </SafeAreaProvider>);
    await waitFor(() => expect(view.getByTestId('thread-scroll')).toBeTruthy());
    expect(StyleSheet.flatten(view.getByTestId('thread-scroll').props.contentContainerStyle).paddingBottom).toBe(space.xl + 24);
  });
  it('深色下「总是这样处理」关闭态拇指用弱文字色，不再与轨道同色', async () => {
    const thread = [makeDetail('m3')];
    const view = await renderThread(makeClient(thread), DARK);
    await fireEvent.press(await view.findByTestId('thread-headers-toggle-m3'));
    await fireEvent.press(await view.findByTestId('thread-categorize-m3'));
    await waitFor(() => expect(view.getByTestId('recategorize-remember')).toBeTruthy());
    expect(view.getByTestId('recategorize-remember').props.thumbTintColor).toBe(dark.textMuted);
    expect(view.getByTestId('recategorize-remember').props.trackColorForFalse).toBe(dark.inputBorder);
    await fireEvent(view.getByTestId('recategorize-remember'), 'valueChange', true);
    expect(view.getByTestId('recategorize-remember').props.thumbTintColor).toBe(dark.onAccent);
  });
});

describe('ThreadDetailScreen：改分类与记住发件人规则', () => {
  const thread = [makeDetail('m3')];
  it('勾选「以后都这样分」后把 remember 一起发给后端', async () => {
    const client = makeClient(thread);
    const view = await renderThread(client);
    await fireEvent.press(await view.findByTestId('thread-headers-toggle-m3'));
    await fireEvent.press(await view.findByTestId('thread-categorize-m3'));
    await waitFor(() => expect(view.getByTestId('recategorize-sheet')).toBeTruthy());
    await fireEvent(view.getByTestId('recategorize-remember'), 'valueChange', true);
    await fireEvent.press(view.getByTestId('recategorize-junk'));
    await waitFor(() => expect(client.recategorizeMessage).toHaveBeenCalledWith('m3', { target: 'junk', remember: true }));
    await waitFor(() => expect(view.getByText('已改为「垃圾邮件」')).toBeTruthy());
  });
  it('API 错误文案不泄漏上游内容', async () => {
    const client = makeClient(thread, { recategorizeMessage: jest.fn(async () => { throw new UnifoldApiError('NO_JUNK_FOLDER', 'no junk folder', 409); }) } as Partial<UnifoldClient>);
    const view = await renderThread(client);
    await fireEvent.press(await view.findByTestId('thread-headers-toggle-m3'));
    await fireEvent.press(await view.findByTestId('thread-categorize-m3'));
    await fireEvent.press(await view.findByTestId('recategorize-junk'));
    await waitFor(() => expect(view.getByText('这个邮箱在服务器上没有垃圾邮件文件夹')).toBeTruthy());
  });
});

describe('ThreadDetailScreen：附件流式下载与分享', () => {
  const thread = [makeDetail('m3', { attachments: [ATTACHMENT] }, { is_read: false, has_attachments: true })];
  it('带 Bearer 头流式下载到缓存目录，落盘后交系统分享面板', async () => {
    const view = await renderThread(makeClient(thread));
    await waitFor(() => expect(view.getByTestId('attachment-att1')).toBeTruthy());
    expect(view.getByText('2.0 KB · application/pdf')).toBeTruthy();
    await fireEvent.press(view.getByTestId('attachment-att1'));
    await waitFor(() => expect(FileSystem.createDownloadResumable).toHaveBeenCalledTimes(1));
    const [url, target, options] = FileSystem.createDownloadResumable.mock.calls[0] as [string, string, { headers: Record<string, string> }];
    expect(url).toBe('https://mail.example.test/api/v1/attachments/att1/download');
    expect(target).toMatch(/^file:\/\/\/cache\/attachments-v2\/[a-f0-9]+\/att1\/download-\d+-\d+\.part$/);
    expect(options.headers).toEqual({ Authorization: 'Bearer tok-123' });
    await waitFor(() => expect(Sharing.shareAsync).toHaveBeenCalledWith(expect.stringMatching(/^file:\/\/\/cache\/attachments-v2\/[a-f0-9]+\/att1\/发票\.pdf$/), { mimeType: 'application/pdf', dialogTitle: '发票.pdf' }));
  });
  it('设备没有分享面板时提示，而不是假装成功', async () => {
    Sharing.isAvailableAsync.mockResolvedValueOnce(false);
    const view = await renderThread(makeClient(thread));
    await waitFor(() => expect(view.getByTestId('attachment-att1')).toBeTruthy());
    await fireEvent.press(view.getByTestId('attachment-att1'));
    await waitFor(() => expect(view.getByText('这台设备没有可用的分享面板')).toBeTruthy());
    expect(Sharing.shareAsync).not.toHaveBeenCalled();
  });
  it('401 刷新后重试一次；403 文件被删除且不分享', async () => {
    const create = FileSystem.createDownloadResumable;
    create.mockImplementationOnce(() => ({ downloadAsync: async () => ({ uri: 'partial', status: 401 }), cancelAsync: async () => undefined }));
    create.mockImplementationOnce(() => ({ downloadAsync: async () => ({ uri: 'error', status: 403 }), cancelAsync: async () => undefined }));
    const refreshNativeDownloadToken = jest.fn(async () => 'fresh');
    const view = await renderThread(makeClient(thread, { refreshNativeDownloadToken } as Partial<UnifoldClient>));
    await waitFor(() => expect(view.getByTestId('attachment-att1')).toBeTruthy());
    await fireEvent.press(view.getByTestId('attachment-att1'));
    await waitFor(() => expect(FileSystem.deleteAsync).toHaveBeenCalled());
    expect(create).toHaveBeenCalledTimes(2);
    expect(refreshNativeDownloadToken).toHaveBeenCalledTimes(1);
    expect(Sharing.shareAsync).not.toHaveBeenCalled();
  });
});
