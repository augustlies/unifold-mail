import { QueryClient, QueryObserver } from '@tanstack/react-query';
import type { UnifoldClient } from '@unifold/shared';
import { applyMailAction } from './mailActions';

const all = ['messages', { folderRole: 'inbox' }];
const unread = ['messages', { folderRole: 'inbox', unreadOnly: true }];
const search = ['search', 'files'];
const thread = ['thread', 'thread'];
const folders = ['folders', 'account'];
const messages = (is_read: boolean) => [{
  id: 'mail', account_id: 'account', folder_id: 'folder', is_read,
}];
const page = (rows = messages(false)) => ({ pages: [{ messages: rows, next_cursor: '', total: rows.length }], pageParams: [''] });
const folder = (unread_count: number) => [{ id: 'folder', unread_count }];
const detail = (read: boolean) => ({ messages: messages(read).map((message) => ({ message })) });

function fixture() {
  const cache = new QueryClient();
  for (const key of [all, unread, search]) cache.setQueryData(key, page());
  cache.setQueryData(thread, detail(false));
  cache.setQueryData(folders, folder(1));
  const batchAction = jest.fn(async (..._args: unknown[]) => ({ applied: true, count: 1 }));
  const client = { batchAction } as unknown as UnifoldClient;
  return { cache, client, batchAction };
}

it('a read from Thread updates both lists and counts, and invalidates related queries without SSE', async () => {
  const { cache, client } = fixture();
  const accountRefresh = jest.fn(async () => []);
  const observer = new QueryObserver(cache, { queryKey: ['accounts'], queryFn: accountRefresh });
  const dispose = observer.subscribe(() => {});
  await observer.refetch();
  accountRefresh.mockClear();
  await expect(applyMailAction(cache, client, ['mail'], 'mark_read')).resolves.toBe(true);
  expect(cache.getQueryData(all)).toEqual(page(messages(true)));
  expect(cache.getQueryData(unread)).toMatchObject({ pages: [{ messages: [] }] });
  expect(cache.getQueryData(search)).toEqual(page(messages(true)));
  expect(cache.getQueryData(thread)).toEqual(detail(true));
  expect(cache.getQueryData(folders)).toEqual(folder(0));
  expect(accountRefresh).toHaveBeenCalledTimes(1);
  for (const key of [all, unread, search, thread, folders]) expect(cache.getQueryState(key)?.isInvalidated).toBe(true);
  dispose();
});

it('suppresses duplicate gestures on one mail and rolls back a rejected read', async () => {
  const { cache, client, batchAction } = fixture();
  let reject!: (error: Error) => void;
  let started!: () => void;
  const batchStarted = new Promise<void>((resolve) => { started = resolve; });
  batchAction.mockImplementationOnce(() => {
    started();
    return new Promise((_done, fail) => { reject = fail; });
  });
  const reading = applyMailAction(cache, client, ['mail'], 'mark_read');
  await batchStarted;
  expect(cache.getQueryData(unread)).toMatchObject({ pages: [{ messages: [] }] });
  await expect(applyMailAction(cache, client, ['mail'], 'mark_read')).resolves.toBeUndefined();
  reject(new Error('fake transport failure'));
  await expect(reading).resolves.toBe(false);
  expect(batchAction).toHaveBeenCalledTimes(1);
  expect(cache.getQueryData(unread)).toEqual(page());
  expect(cache.getQueryData(all)).toEqual(page());
  expect(cache.getQueryData(folders)).toEqual(folder(1));
});

it('serializes opposite read gestures so out-of-order responses cannot win', async () => {
  const { cache, client, batchAction } = fixture();
  let accept!: (value: { applied: boolean; count: number }) => void;
  let started!: () => void;
  const batchStarted = new Promise<void>((resolve) => { started = resolve; });
  batchAction.mockImplementationOnce(() => {
    started();
    return new Promise((resolve) => { accept = resolve; });
  });
  const first = applyMailAction(cache, client, ['mail'], 'mark_read');
  await batchStarted;
  const second = applyMailAction(cache, client, ['mail'], 'mark_unread');
  expect(batchAction).toHaveBeenCalledTimes(1);
  accept({ applied: true, count: 1 });
  await expect(Promise.all([first, second])).resolves.toEqual([true, true]);
  expect(batchAction.mock.calls.map((call) => call[1])).toEqual(['mark_read', 'mark_unread']);
  expect(cache.getQueryData(all)).toEqual(page());
  expect(cache.getQueryData(search)).toEqual(page());
  expect(cache.getQueryData(folders)).toEqual(folder(1));
});
