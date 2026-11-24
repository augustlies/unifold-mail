import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { MessageDetail, UnifoldClient } from '@unifold/shared';
import { ThreadDetailScreen } from './ThreadDetailScreen';
import { setMobileLocale } from '../i18n/mobileI18n';
import { m3Light, m3Dark } from '../theme/m3Tokens';
import { ThemeContext, type ThemeContextValue } from '../theme/ThemeProvider';
import { light } from '../theme/tokens';

jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);
jest.mock('lucide-react-native', () => new Proxy({}, { get: (_, key) => key === '__esModule' ? false : () => null }));
jest.mock('react-native-webview', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  const RN = jest.requireActual<typeof import('react-native')>('react-native');
  return { WebView: (props: Record<string, unknown>) => React.createElement(RN.View, props) };
});
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(async () => true) }));
jest.mock('expo-sharing', () => ({ isAvailableAsync: jest.fn(async () => true), shareAsync: jest.fn(async () => undefined) }));
jest.mock('expo-file-system/legacy', () => ({
  cacheDirectory: 'file:///cache/', makeDirectoryAsync: jest.fn(async () => undefined),
  getInfoAsync: jest.fn(async () => ({ exists: false, isDirectory: false, size: 0 })),
  deleteAsync: jest.fn(async () => undefined), readAsStringAsync: jest.fn(async () => ''),
  writeAsStringAsync: jest.fn(async () => undefined), moveAsync: jest.fn(async () => undefined),
  createDownloadResumable: jest.fn(() => ({ downloadAsync: jest.fn(async () => ({ uri: 'file:///cache/file' })), cancelAsync: jest.fn() })),
}));
setMobileLocale('zh-CN');

const theme: ThemeContextValue = { mode: 'light', scheme: 'light', colors: light, m3Colors: m3Light, reduceMotion: false, setMode: () => {} };
function detail(): MessageDetail {
  return {
    message: {
      id: 'm1', account_id: 'a1', thread_id: 't1', subject: '主题完整显示', from_name: 'Ada',
      from_address: 'ada@example.test', to_json: '[]', cc_json: '', bcc_json: '', snippet: '摘要',
      is_read: true, is_starred: false, is_answered: false, is_draft: false, has_attachments: false,
      attachment_names: '', size_bytes: 0, sent_at: 1_700_000_000, received_at: 1_700_000_000, folder_id: 'inbox',
    } as MessageDetail['message'],
    body_html: '', body_plain: '正文', attachments: [],
  };
}

function makeClient() {
  return {
    getThread: jest.fn(async () => ({ messages: [detail()] })),
    listAccounts: jest.fn(async () => ({ accounts: [] })),
    listFolders: jest.fn(async () => ({ folders: [{ id: 'inbox', account_id: 'a1', role: 'inbox', display_name: '收件箱' }] })),
    batchAction: jest.fn(async () => ({ updated: 1 })),
    recategorizeMessage: jest.fn(async () => ({ message_id: 'm1', target: 'billing', moved: false })),
  } as unknown as UnifoldClient;
}

async function setup(client = makeClient(), props: Partial<React.ComponentProps<typeof ThreadDetailScreen>> = {}) {
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false, networkMode: 'always' } } });
  const view = await render(
    <ThemeContext.Provider value={theme}>
      <QueryClientProvider client={cache}><ThreadDetailScreen threadId="t1" client={client} {...props} /></QueryClientProvider>
    </ThemeContext.Provider>,
  );
  await waitFor(() => expect(view.getByText('正文')).toBeTruthy());
  return view;
}

beforeEach(async () => { await act(() => onlineManager.setOnline(true)); });
afterEach(async () => { await act(() => onlineManager.setOnline(true)); });

it('通过回复面板分别发起回复、全部回复和转发', async () => {
  const onCompose = jest.fn();
  const view = await setup(makeClient(), { onCompose });
  for (const [id, mode] of [['thread-action-reply', 'reply'], ['thread-action-reply-all', 'replyAll'], ['thread-action-forward', 'forward']] as const) {
    await fireEvent.press(view.getByTestId('thread-reply'));
    expect(view.getByTestId('thread-reply-sheet')).toBeTruthy();
    await fireEvent.press(view.getByTestId(id));
    expect(view.queryByTestId('thread-reply-sheet')).toBeNull();
    expect(onCompose).toHaveBeenLastCalledWith(mode, 'm1');
  }
});

it('更多面板提供改分类、标未读和星标操作', async () => {
  const client = makeClient();
  const onBack = jest.fn();
  const view = await setup(client, { onBack });
  await fireEvent.press(view.getByTestId('thread-more'));
  expect(view.getByTestId('thread-more-sheet')).toBeTruthy();
  await fireEvent.press(view.getByTestId('thread-action-recategorize'));
  await fireEvent.press(await view.findByTestId('recategorize-billing'));
  await waitFor(() => expect(client.recategorizeMessage).toHaveBeenCalledWith('m1', { target: 'billing', remember: false }));

  await fireEvent.press(view.getByTestId('thread-more'));
  await fireEvent.press(view.getByTestId('thread-action-star'));
  await waitFor(() => expect(client.batchAction).toHaveBeenCalledWith(['m1'], 'star'));

  await fireEvent.press(view.getByTestId('thread-more'));
  await fireEvent.press(view.getByTestId('thread-action-unread'));
  await waitFor(() => expect(client.batchAction).toHaveBeenCalledWith(['m1'], 'mark_unread'));
  expect(onBack).toHaveBeenCalled();
});

it('离线时四项底栏动作禁用，恢复联网后重新可用', async () => {
  await act(() => onlineManager.setOnline(false));
  const view = await setup();
  const ids = ['thread-reply', 'thread-archive', 'thread-trash', 'thread-more'];
  await waitFor(() => ids.forEach((id) => expect(view.getByTestId(id).props.accessibilityState.disabled).toBe(true)));
  for (const id of ids) await fireEvent.press(view.getByTestId(id));
  expect(view.queryByTestId('thread-reply-sheet')).toBeNull();
  expect(view.queryByTestId('thread-more-sheet')).toBeNull();
  await act(() => onlineManager.setOnline(true));
  await waitFor(() => ids.forEach((id) => expect(view.getByTestId(id).props.accessibilityState.disabled).toBe(false)));
});
