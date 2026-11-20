import type { InfiniteData, QueryClient, QueryKey } from '@tanstack/react-query';
import type { BatchActionType, Folder, ListMessagesParams, MessageList, MessageSummary, UnifoldClient } from '@unifold/shared';

const roots = ['messages', 'search', 'thread', 'accounts', 'folders'];
type Job = { action: BatchActionType; folder?: string; done: Promise<void> };
const pending = new WeakMap<QueryClient, Map<string, Job>>();
const retired = new WeakSet<QueryClient>();

/** Discard queued and late mail actions when this account's query client is retired. */
export function retireMailActions(cache: QueryClient): void {
  retired.add(cache);
}
type Pages = InfiniteData<MessageList>;
type ThreadDetailPayload = Awaited<ReturnType<UnifoldClient['getThread']>>;
type Change = (row: MessageSummary, key: QueryKey) => MessageSummary | null;

function patchLists(cache: QueryClient, ids: Set<string>, change: Change): () => void {
  const undo: (() => void)[] = [];
  for (const root of ['messages', 'search']) {
    for (const [key, data] of cache.getQueriesData<Pages>({ queryKey: [root] })) {
      const pages = data?.pages?.map((page, pageIndex) => {
        const previous = page.messages.flatMap((row, index) => ids.has(row.id) ? [{ row, index }] : []);
        if (!previous.length) return page;
        undo.push(() => {
          if (!cache.getQueryData(key)) return;
          cache.setQueryData<Pages>(key, (current) => current && ({
            ...current,
            pages: current.pages.map((latest, i) => {
              if (i !== pageIndex) return latest;
              const messages = [...latest.messages];
              for (const { row, index } of previous) {
                const existing = messages.findIndex((item) => item.id === row.id);
                if (existing < 0) messages.splice(index, 0, row);
                else messages[existing] = row;
              }
              return { ...latest, messages };
            }),
          }));
        });
        return { ...page, messages: page.messages.flatMap((row) => ids.has(row.id) ? change(row, key) ?? [] : row) };
      });
      if (data && pages?.some((page, i) => page !== data.pages[i])) cache.setQueryData(key, { ...data, pages });
    }
  }
  return () => undo.forEach((restore) => restore());
}

function listChange(action: BatchActionType, folder?: string): Change {
  return (row, key) => {
    const params = key[0] === 'messages' ? key[1] as ListMessagesParams : undefined;
    if (action === 'delete_permanently') return null;
    if (action === 'mark_read' || action === 'mark_unread') {
      const is_read = action === 'mark_read';
      return is_read && params?.unreadOnly ? null : { ...row, is_read };
    }
    if (action === 'star' || action === 'unstar') return { ...row, is_starred: action === 'star' };
    if (action === 'archive' && params && (
      (params.folderId && params.folderId === row.folder_id && params.folderRole !== 'archive') ||
      (!params.folderId && params.folderRole === 'inbox' && (!row.locations?.length
        || row.locations.filter((location) => location.folder_role === 'inbox').every((location) => location.folder_id === row.folder_id)))
    )) return null;
    if (action === 'move' && params && folder !== row.folder_id && (
      (params.folderId && params.folderId === row.folder_id) ||
      (!params.folderId && params.folderRole !== 'all' && params.folderRole !== 'starred')
    )) return null;
    return row;
  };
}

function readCountDeltas(cache: QueryClient, ids: Set<string>, isRead: boolean) {
  const seen = new Set<string>();
  const deltas = new Map<string, number>();
  const add = (row: Pick<MessageSummary, 'id' | 'folder_id' | 'is_read'>) => {
    if (!ids.has(row.id) || seen.has(row.id)) return;
    seen.add(row.id);
    if (row.is_read !== isRead) deltas.set(row.folder_id, (deltas.get(row.folder_id) ?? 0) + (isRead ? -1 : 1));
  };
  for (const [, data] of cache.getQueriesData<ThreadDetailPayload>({ queryKey: ['thread'] })) {
    data?.messages?.forEach(({ message }) => add(message));
  }
  for (const root of ['messages', 'search']) {
    for (const [, data] of cache.getQueriesData<Pages>({ queryKey: [root] })) {
      data?.pages?.forEach((page) => page.messages.forEach(add));
    }
  }
  return deltas;
}

/** Keep list, search, thread and counts in sync after a mobile mail action, even without SSE. */
export async function applyMailAction(
  cache: QueryClient, client: UnifoldClient, messageIds: string[], action: BatchActionType, folder?: string,
): Promise<boolean | undefined> {
  if (retired.has(cache)) return;
  let busy = pending.get(cache);
  if (!busy) pending.set(cache, busy = new Map());
  const previous = new Set<Promise<void>>();
  const ids = new Set(messageIds.filter((id) => {
    const prior = busy.get(id);
    if (prior?.action === action && prior.folder === folder) return false;
    if (prior) previous.add(prior.done);
    return true;
  }));
  if (!ids.size) return;
  let finish!: () => void;
  const job = { action, folder, done: new Promise<void>((done) => { finish = done; }) };
  ids.forEach((id) => busy.set(id, job));
  const filter = { predicate: ({ queryKey }: { queryKey: QueryKey }) => roots.includes(String(queryKey[0])) };
  const change = listChange(action, folder);
  let undo = () => {};
  let ok = false;
  try {
    if (previous.size) await Promise.all(previous);
    if (retired.has(cache)) return;
    await cache.cancelQueries(filter);
    if (retired.has(cache)) return;
    const reading = action === 'mark_read' || action === 'mark_unread';
    const deltas = reading ? readCountDeltas(cache, ids, action === 'mark_read') : null;
    undo = patchLists(cache, ids, change);
    const result = folder
      ? await client.batchAction([...ids], action, folder)
      : await client.batchAction([...ids], action);
    if (retired.has(cache)) return;
    if (typeof result?.count === 'number' && result.count !== ids.size) {
      undo();
    } else {
      // A pull-to-refresh during the action might have replaced the optimistic page.
      await cache.cancelQueries(filter);
      if (retired.has(cache)) return;
      patchLists(cache, ids, change);
      if (deltas?.size) {
        cache.setQueriesData<Folder[]>({ queryKey: ['folders'] }, (folders) => folders?.map((folder) => {
          const delta = deltas.get(folder.id);
          return delta ? { ...folder, unread_count: Math.max(0, folder.unread_count + delta) } : folder;
        }));
      }
      if (reading) {
        cache.setQueriesData<ThreadDetailPayload>({ queryKey: ['thread'] }, (data) => data?.messages ? ({
          ...data,
          messages: data.messages.map((detail) => ids.has(detail.message.id)
            ? { ...detail, message: { ...detail.message, is_read: action === 'mark_read' } }
            : detail),
        }) : data);
      }
      if (action === 'star' || action === 'unstar') {
        cache.setQueriesData<ThreadDetailPayload>({ queryKey: ['thread'] }, (data) => data?.messages ? ({
          ...data,
          messages: data.messages.map((detail) => ids.has(detail.message.id)
            ? { ...detail, message: { ...detail.message, is_starred: action === 'star' } }
            : detail),
        }) : data);
      }
      if (action === 'delete_permanently') {
        cache.setQueriesData<ThreadDetailPayload>({ queryKey: ['thread'] }, (data) => data?.messages ? ({
          ...data, messages: data.messages.filter((detail) => !ids.has(detail.message.id)),
        }) : data);
      }
      ok = true;
    }
  } catch {
    if (retired.has(cache)) return;
    undo();
  } finally {
    ids.forEach((id) => { if (busy.get(id) === job) busy.delete(id); });
    finish();
    if (!busy.size && !retired.has(cache)) void cache.invalidateQueries(filter);
  }
  return ok;
}
