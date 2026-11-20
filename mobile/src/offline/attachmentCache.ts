import * as FileSystem from 'expo-file-system/legacy';
import { cacheScopeId } from './cacheScope';

let generation = 0;
let clearing: Promise<void> | undefined;
const writes = new Set<Promise<unknown>>();
const cancellations = new Set<() => void>();

/** Uses the same case-sensitive user namespace as persisted mail. */
export function attachmentCacheScope(serverUrl: string, username: string): string {
  return cacheScopeId({ serverUrl, username });
}

/** Register cancellation before any asynchronous filesystem or network work. */
export function registerAttachmentCancellation(cancel: () => void): () => void {
  cancellations.add(cancel);
  return () => { cancellations.delete(cancel); };
}

/** Track filesystem work, including cancellation cleanup, but never the share sheet. */
export async function writeCachedAttachment<T>(write: (root: string, current: () => boolean) => Promise<T>): Promise<T> {
  const epoch = generation;
  await clearing;
  if (epoch !== generation || !FileSystem.cacheDirectory) throw new Error('Attachment cache unavailable');
  const current = () => epoch === generation;
  const job = write(`${FileSystem.cacheDirectory}attachments-v2/`, current);
  writes.add(job);
  try {
    const result = await job;
    if (!current()) throw new Error('Attachment cache cleared');
    return result;
  } finally { writes.delete(job); }
}

/** Cancel transfers before draining their cleanup; a generation prevents late publication. */
export function clearAttachmentCache(): Promise<void> {
  if (clearing) return clearing;
  generation += 1;
  for (const cancel of cancellations) cancel();
  const job = Promise.allSettled([...writes]).then(async () => {
    if (FileSystem.cacheDirectory) {
      await FileSystem.deleteAsync(`${FileSystem.cacheDirectory}attachments-v2/`, { idempotent: true });
      await FileSystem.deleteAsync(`${FileSystem.cacheDirectory}attachments/`, { idempotent: true });
    }
  });
  clearing = job.finally(() => { clearing = undefined; });
  return clearing;
}
