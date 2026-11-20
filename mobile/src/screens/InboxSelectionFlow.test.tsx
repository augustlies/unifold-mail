import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Account, MessageSummary, UnifoldClient } from '@unifold/shared';
import { setMobileLocale } from '../i18n/mobileI18n';
import { ThemeContext } from '../theme/ThemeProvider';
import { light } from '../theme/tokens';
import { InboxScreen } from './InboxScreen';

jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);
jest.mock('react-native-webview', () => ({ WebView: () => null }));
jest.mock('lucide-react-native', () => new Proxy({}, { get: (_, key) => key === '__esModule' ? false : () => null }));

setMobileLocale('zh-CN');
const theme = { mode: 'light' as const, scheme: 'light' as const, colors: light, reduceMotion: false, setMode: jest.fn() };
const rows = ['one', 'two'].map((id) => ({ id, account_id: 'a1', thread_id: id, from_address: 'sender@example.test', subject: id,
  from_name: 'Sender', snippet: '', received_at: 1_700_000_000, is_read: true, folder_id: 'inbox-a1' }) as MessageSummary);
const account = { id: 'a1', email_address: 'mailbox@example.test' } as Account;

async function setup(messages = rows, accounts = [account], cursor = '') {
  const listMessages = jest.fn(async (_params?: { cursor?: string }) => ({ messages, next_cursor: cursor, total: messages.length }));
  const batchAction = jest.fn();
  const client = { listMessages, batchAction, listAccounts: async () => ({ accounts }), listFolders: async () => ({ folders: [] }) } as unknown as UnifoldClient;
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const onOpenThread = jest.fn();
  const onAddAccount = jest.fn();
  return { listMessages, batchAction, onOpenThread, onAddAccount, view: await render(
    <ThemeContext.Provider value={theme}><QueryClientProvider client={cache}>
      <InboxScreen client={client} onOpenThread={onOpenThread} onAddAccount={onAddAccount} />
    </QueryClientProvider></ThemeContext.Provider>,
  ) };
}

it('long press selects a row; taps extend selection until exit restores navigation', async () => {
  const { view, onOpenThread, batchAction } = await setup();
  await fireEvent(await view.findByTestId('message-row-one'), 'longPress');
  expect(view.getByText('已选 1 封邮件')).toBeTruthy();
  await fireEvent.press(view.getByTestId('message-row-two'));
  expect(view.getByText('已选 2 封邮件')).toBeTruthy();
  expect(onOpenThread).not.toHaveBeenCalled();
  await fireEvent.press(view.getByTestId('batch-selection-exit'));
  expect(view.queryByTestId('inbox-batch-bar')).toBeNull();
  expect(view.getByTestId('message-row-one').props.accessibilityState.selected).toBe(false);
  await fireEvent.press(view.getByTestId('message-row-two'));
  expect(onOpenThread).toHaveBeenCalledWith('two', undefined);
  expect(batchAction).not.toHaveBeenCalled();
});

it('keeps the first page visible when continuation fails, then retries the same cursor', async () => {
  const { view, listMessages } = await setup(rows.slice(0, 1), [account], 'p2');
  await view.findByTestId('message-row-one');
  listMessages.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ messages: rows.slice(1), next_cursor: '', total: 2 });
  await fireEvent(view.getByTestId('inbox-list'), 'endReached', { distanceFromEnd: 0 });
  const retry = await view.findByRole('button', { name: '重试' });
  expect(view.getByTestId('message-row-one')).toBeTruthy();
  await fireEvent.press(retry);
  await view.findByTestId('message-row-two');
  expect(listMessages.mock.calls.map(([params]) => params?.cursor)).toEqual([undefined, 'p2', 'p2']);
  await waitFor(() => expect(view.queryByRole('button', { name: '重试' })).toBeNull());
});

it('offers the existing add account flow when there are no mailboxes', async () => {
  const { view, onAddAccount } = await setup([], []);
  await fireEvent.press(await view.findByTestId('home-add-account'));
  expect(onAddAccount).toHaveBeenCalledTimes(1);
});
