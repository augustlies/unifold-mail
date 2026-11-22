import * as Clipboard from 'expo-clipboard';
import { act, fireEvent, render, waitFor, within } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Folder, MessageDetail, UnifoldClient } from '@unifold/shared';
import { clearSnackbars, SnackbarHost } from '../components/SnackbarHost';
import { retireMailActions } from '../hooks/mailActions';
import { setMobileLocale, t } from '../i18n/mobileI18n';
import { ThemeContext } from '../theme/ThemeProvider';
import { light } from '../theme/tokens';
import { ThreadDetailScreen } from './ThreadDetailScreen';

jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);
jest.mock('react-native-webview', () => ({ WebView: () => null }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(async () => true) }));
jest.mock('lucide-react-native', () => new Proxy({}, { get: (_, key) => key === '__esModule' ? false : () => null }));

setMobileLocale('zh-CN');
const theme = { mode: 'light' as const, scheme: 'light' as const, colors: light, reduceMotion: false, setMode: jest.fn() };
const address = 'complete.reply.address.with.a.long.local.part@example.test';
const folders = [
  ['a1', 'inbox-a1', 'inbox'], ['a1', 'sent-a1', 'sent'], ['a1', 'archive-a1', 'archive'],
  ['a2', 'inbox-a2', 'inbox'], ['a2', 'trash-a2', 'trash'],
].map(([account_id, id, role]) => ({ account_id, id, role }) as Folder);
const messages = folders.map(({ id, account_id }, index) => ({
  body_plain: 'message body', body_html: '', attachments: [], message: {
    id: `m${index}`, account_id, folder_id: id, thread_id: 'thread', is_read: true, is_starred: false,
    subject: 'Thread', from_address: 'from@example.test', to_json: '[{"address":"to@example.test"}]',
    cc_json: '[{"address":"cc@example.test"}]', reply_to_json: JSON.stringify([{ address }]),
    sent_at: 1_700_000_000, received_at: 1_700_000_000,
  } as MessageDetail['message'],
}));

async function setup(configure?: (list: jest.Mock) => void) {
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const batchAction = jest.fn(async (ids: string[], _action: string, _folder?: string) => ({ count: ids.length }));
  const listFolders = jest.fn(async (id: string) => ({ folders: folders.filter((folder) => folder.account_id === id) }));
  configure?.(listFolders);
  const client = { batchAction, listFolders, getThread: async () => ({ messages }),
    listAccounts: async () => ({ accounts: [{ id: 'a1', email_address: 'account@example.test' }] }) } as unknown as UnifoldClient;
  const onBack = jest.fn();
  return { cache, batchAction, onBack, view: await render(
    <ThemeContext.Provider value={theme}><QueryClientProvider client={cache}>
      <ThreadDetailScreen client={client} threadId="thread" onBack={onBack} /><SnackbarHost />
    </QueryClientProvider></ThemeContext.Provider>,
  ) };
}

beforeEach(() => clearSnackbars());

it('archives all eligible messages by mailbox and undoes each move to its original folder', async () => {
  const { view, batchAction, onBack } = await setup();
  const archive = view.getByTestId('thread-archive');
  await waitFor(() => expect(archive.props.accessibilityState.disabled).toBe(false));
  await act(() => { fireEvent.press(archive); fireEvent.press(archive); });
  await waitFor(() => expect(onBack).toHaveBeenCalledTimes(1));
  expect(batchAction.mock.calls).toEqual([[['m0', 'm1'], 'archive'], [['m3'], 'archive']]);
  await fireEvent.press(await view.findByTestId('snackbar-action'));
  await waitFor(() => expect(batchAction.mock.calls.slice(2)).toEqual([
    [['m0'], 'move', 'inbox-a1'], [['m1'], 'move', 'sent-a1'], [['m3'], 'move', 'inbox-a2'],
  ]));
});

it('keeps the thread open on partial archive failure and only offers undo for confirmed moves', async () => {
  const { view, batchAction, onBack } = await setup();
  batchAction.mockResolvedValueOnce({ count: 2 }).mockRejectedValueOnce(new Error('failed'));
  const archive = view.getByTestId('thread-archive');
  await waitFor(() => expect(archive.props.accessibilityState.disabled).toBe(false));
  await fireEvent.press(archive);
  expect(await view.findByText(t('mobile.inbox.partialActionFailed'))).toBeTruthy();
  expect(onBack).not.toHaveBeenCalled();
  await fireEvent.press(view.getByTestId('snackbar-action'));
  await waitFor(() => expect(batchAction.mock.calls.slice(2)).toEqual([[['m0'], 'move', 'inbox-a1'], [['m1'], 'move', 'sent-a1']]));
});

it('waits for missing folder data, retries it, and trashes the conversation except existing trash', async () => {
  const { view, batchAction, onBack } = await setup((list) => list.mockResolvedValueOnce({ folders: [] }));
  const trash = view.getByTestId('thread-trash');
  const retry = await view.findByTestId('thread-folders-retry');
  expect(trash.props.accessibilityState.disabled).toBe(true);
  await fireEvent.press(trash);
  expect(batchAction).not.toHaveBeenCalled();
  await fireEvent.press(retry);
  await waitFor(() => expect(trash.props.accessibilityState.disabled).toBe(false));
  await fireEvent.press(trash);
  await waitFor(() => expect(onBack).toHaveBeenCalledTimes(1));
  expect(batchAction.mock.calls).toEqual([[['m0', 'm1', 'm2'], 'trash'], [['m3'], 'trash']]);
});

it('does not report success or exit when a retired cache drops the operation', async () => {
  const { view, batchAction, onBack, cache } = await setup();
  const archive = view.getByTestId('thread-archive');
  await waitFor(() => expect(archive.props.accessibilityState.disabled).toBe(false));
  retireMailActions(cache);
  await fireEvent.press(archive);
  expect(await view.findByText(t('mail.inbox.actionFailed'))).toBeTruthy();
  expect(batchAction).not.toHaveBeenCalled();
  expect(onBack).not.toHaveBeenCalled();
});

it('expands the complete message headers, copies the full Reply-To, and stars only that entry', async () => {
  const { view, batchAction } = await setup();
  expect(view.queryByTestId('thread-headers-m0')).toBeNull();
  await fireEvent.press(await view.findByTestId('thread-entry-collapsed-m0'));
  await fireEvent.press(await view.findByTestId('thread-headers-toggle-m0'));
  const headers = within(view.getByTestId('thread-headers-m0'));
  for (const value of ['from@example.test', 'to@example.test', 'cc@example.test', address, 'account@example.test', String(new Date(1_700_000_000_000).getFullYear())]) {
    expect(headers.getByText(new RegExp(value.replace(/\./g, '\\.')))).toBeTruthy();
  }
  await fireEvent.press(view.getByRole('button', { name: t('mobile.thread.copyAddress', { address }) }));
  expect(Clipboard.setStringAsync).toHaveBeenCalledWith(address);
  await fireEvent.press(view.getByTestId('thread-star-m0'));
  await waitFor(() => expect(batchAction.mock.calls).toEqual([[['m0'], 'star']]));
});
