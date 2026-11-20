import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider, onlineManager } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import type { Folder, MessageSummary, UnifoldClient } from '@unifold/shared';
import { InboxBatchBar } from './InboxBatchBar';
import { setMobileLocale } from '../i18n/mobileI18n';
import { ThemeContext } from '../theme/ThemeProvider';
import { light } from '../theme/tokens';

jest.mock('lucide-react-native', () => Object.fromEntries(
  ['Archive', 'Check', 'FolderInput', 'Mail', 'MailOpen', 'Star', 'Trash2', 'X'].map((name) => [name, () => null]),
));
jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);

setMobileLocale('zh-CN');
const theme = { mode: 'light' as const, scheme: 'light' as const, colors: light, reduceMotion: false, setMode: jest.fn() };
const rows = [
  { id: 'one', account_id: 'a1', folder_id: 'original1' },
  { id: 'two', account_id: 'a2', folder_id: 'original2' },
] as MessageSummary[];
const folder = (id: string, account_id: string, role: string) => ({ id, account_id, role, display_name: id }) as Folder;

async function setup(role = 'inbox') {
  const batchAction = jest.fn(async (_ids: string[], _action: string, _target?: string) => ({ count: 1 }));
  const listFolders = jest.fn(async (account: string) => ({ folders: [
    folder('foreign', 'other', 'inbox'), folder(`inbox-${account}`, account, 'inbox'),
    folder(`target-${account}`, account, 'custom'),
  ] }));
  const client = { batchAction, listFolders } as unknown as UnifoldClient;
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  function Selection() {
    const [selected, setSelected] = useState(rows);
    const lock = useRef(false);
    return selected.length ? <InboxBatchBar client={client} selected={selected} selectionFolderRole={role} accounts={[]} writeLock={lock} onChange={setSelected} /> : null;
  }
  return { batchAction, listFolders, view: await render(
    <ThemeContext.Provider value={theme}><QueryClientProvider client={cache}><Selection /></QueryClientProvider></ThemeContext.Provider>,
  ) };
}

afterEach(async () => { await act(() => onlineManager.setOnline(true)); });

it('moves each mailbox to its own target and advances to the next selected mailbox without a false error', async () => {
  const { view, batchAction } = await setup();
  expect(view.queryByTestId('batch-delete-permanently')).toBeNull();
  await fireEvent.press(view.getByTestId('batch-move'));
  const target = await view.findByTestId('batch-move-folder-target-a1');
  expect(view.queryByTestId('batch-move-folder-foreign')).toBeNull();
  await fireEvent.press(target);
  const nextTarget = await view.findByTestId('batch-move-folder-target-a2');
  expect(view.queryByTestId('batch-action-error')).toBeNull();
  await fireEvent.press(nextTarget);
  await waitFor(() => expect(view.queryByTestId('inbox-batch-bar')).toBeNull());
  expect(batchAction.mock.calls).toEqual([[['one'], 'move', 'target-a1'], [['two'], 'move', 'target-a2']]);
});

it('keeps the failed group selected and retries only that group', async () => {
  const { view, batchAction } = await setup();
  batchAction.mockResolvedValueOnce({ count: 1 }).mockRejectedValueOnce(new Error('failed'));
  await fireEvent.press(view.getByTestId('batch-archive'));
  expect(await view.findByTestId('batch-action-error')).toBeTruthy();
  expect(view.getByText('已选 1 封邮件')).toBeTruthy();
  await fireEvent.press(view.getByTestId('batch-archive'));
  await waitFor(() => expect(view.queryByTestId('inbox-batch-bar')).toBeNull());
  expect(batchAction.mock.calls).toEqual([[['one'], 'archive'], [['two'], 'archive'], [['two'], 'archive']]);
});

it('restores to each source mailbox inbox, ignoring a foreign inbox in the response', async () => {
  const { view, batchAction } = await setup('trash');
  await fireEvent.press(view.getByTestId('batch-restore'));
  await waitFor(() => expect(view.queryByTestId('inbox-batch-bar')).toBeNull());
  expect(batchAction.mock.calls).toEqual([[['one'], 'move', 'inbox-a1'], [['two'], 'move', 'inbox-a2']]);
});

it('requires confirmation in trash, blocks offline confirmation and prevents a second submit or exit during writes', async () => {
  const { view, batchAction } = await setup('trash');
  await fireEvent.press(view.getByTestId('batch-delete-permanently'));
  const confirm = view.getByTestId('batch-delete-confirm-button');
  expect(batchAction).not.toHaveBeenCalled();
  await act(() => onlineManager.setOnline(false));
  await fireEvent.press(confirm);
  expect(batchAction).not.toHaveBeenCalled();
  await act(() => onlineManager.setOnline(true));
  let finish!: (value: { count: number }) => void;
  batchAction.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  await act(() => {
    fireEvent.press(confirm);
    fireEvent.press(confirm);
    fireEvent.press(view.getByTestId('batch-selection-exit'));
  });
  await waitFor(() => expect(batchAction).toHaveBeenCalledTimes(1));
  expect(view.getByTestId('batch-delete-confirm')).toBeTruthy();
  await act(() => finish({ count: 1 }));
  await waitFor(() => expect(view.queryByTestId('inbox-batch-bar')).toBeNull());
  expect(batchAction.mock.calls).toEqual([[['one'], 'delete_permanently'], [['two'], 'delete_permanently']]);
});
