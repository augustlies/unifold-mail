import * as FileSystem from 'expo-file-system/legacy';
import type { AttachmentMeta, UnifoldClient } from '@unifold/shared';
import { attachmentCacheScope, registerAttachmentCancellation, writeCachedAttachment } from './attachmentCache';

let sequence = 0;
const publications = new Map<string, Promise<void>>();
const bytes = (value: string) => unescape(encodeURIComponent(value)).length;

/** Keep each complete Unicode code point and the extension within a 220-byte budget. */
export function safeAttachmentFileName(filename: string, id: string): string {
  const cleaned = filename.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim();
  const fallback = id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80) || 'attachment';
  const name = !cleaned || cleaned === '.' || cleaned === '..' ? fallback : cleaned;
  const truncate = (text: string, limit: number) => {
    let result = '';
    for (const point of text) { if (bytes(result + point) > limit) break; result += point; }
    return result;
  };
  const dot = name.lastIndexOf('.');
  const ext = dot > 0 ? truncate(name.slice(dot), 40) : '';
  return truncate(ext ? name.slice(0, dot) : name, 220 - bytes(ext)) + ext;
}

/** A cancelled operation rejects promptly while native cancellation drains before file deletion. */
export function attachmentTransfer() {
  let cancelled = false;
  let task: ReturnType<typeof FileSystem.createDownloadResumable> | undefined;
  const cancelledTasks = new WeakSet<object>();
  const cancellations: Promise<unknown>[] = [];
  const cancel = () => {
    cancelled = true;
    if (!task || cancelledTasks.has(task)) return;
    cancelledTasks.add(task);
    cancellations.push(task.cancelAsync().catch(() => undefined));
  };
  const drain = async () => {
    let drained = 0;
    while (drained < cancellations.length) {
      const pending = cancellations.slice(drained);
      drained = cancellations.length;
      await Promise.all(pending);
    }
  };
  return { cancel, current: () => !cancelled,
    setTask(next: typeof task) { task = next; if (cancelled) cancel(); }, drain };
}

function completionMarker(target: string): string {
  return `${target}.complete`;
}

function expectedMarker(info: { size: number }, attachment: AttachmentMeta): string {
  return `unifold-attachment-v1:${attachment.encoding}:${attachment.size_bytes}:${info.size}`;
}

async function complete(target: string, attachment: AttachmentMeta): Promise<boolean> {
  const info = await FileSystem.getInfoAsync(target);
  if (!info.exists || info.isDirectory || info.size < 0 || info.size > 100 * 1024 * 1024) return false;
  try {
    const marker = await FileSystem.readAsStringAsync(completionMarker(target));
    return marker === expectedMarker(info, attachment);
  } catch {
    return false;
  }
}

/** Stream into a private staging file, validate, then serialize atomic publication. */
export async function downloadAttachment(
  attachment: AttachmentMeta, client: UnifoldClient,
  session: { serverUrl: string; username: string; accessToken: string },
  transfer: ReturnType<typeof attachmentTransfer>, validSession: () => boolean,
  progress: (fraction: number) => void,
): Promise<string> {
  const unregister = registerAttachmentCancellation(transfer.cancel);
  try {
    return await writeCachedAttachment(async (root, generationCurrent) => {
      const check = () => { if (!transfer.current() || !validSession() || !generationCurrent()) throw new Error('CANCELLED'); };
      check();
      const id = encodeURIComponent(attachment.id);
      const directory = `${root}${attachmentCacheScope(session.serverUrl, session.username)}/${id}/`;
      await FileSystem.makeDirectoryAsync(directory, { intermediates: true });
      check();
      const target = `${directory}${safeAttachmentFileName(attachment.filename, attachment.id)}`;
      const cached = await FileSystem.getInfoAsync(target);
      check();
      if (cached.exists && await complete(target, attachment)) { check(); return target; }
      const partial = `${directory}download-${Date.now()}-${++sequence}.part`;
      try {
        const download = async (token: string) => {
          check();
          const task = FileSystem.createDownloadResumable(client.attachmentDownloadUrl(attachment.id), partial,
            { headers: { Authorization: `Bearer ${token}` } }, (event) => {
              if (transfer.current() && validSession() && event.totalBytesExpectedToWrite > 0) {
                progress(event.totalBytesWritten / event.totalBytesExpectedToWrite);
              }
            });
          transfer.setTask(task);
          const response = await task.downloadAsync();
          check();
          return response;
        };
        let response = await download(session.accessToken);
        if (response?.status === 401) {
          await FileSystem.deleteAsync(partial, { idempotent: true });
          check();
          const token = await client.refreshNativeDownloadToken();
          check();
          if (!token) throw new Error('UNAUTHORIZED');
          response = await download(token);
        }
        if (!response || response.status < 200 || response.status >= 300 || response.status === 206) throw new Error('DOWNLOAD_FAILED');
        const info = await FileSystem.getInfoAsync(partial);
        const header = Object.entries(response.headers ?? {}).find(([key]) => key.toLowerCase() === 'content-length')?.[1];
        // Metadata size may be the MIME encoded size; Content-Length is decoded payload size.
        const expected = attachment.size_bytes;
        const knownSize = Number.isFinite(expected) && expected >= 0;
        const rawEncoding = !attachment.encoding || ['7bit', '8bit', 'binary'].includes(attachment.encoding);
        if (!info.exists || info.isDirectory || info.size < 0 || info.size > 100 * 1024 * 1024 ||
          (rawEncoding && knownSize && info.size !== expected) ||
          (header !== undefined && (!/^\d+$/.test(header) || Number(header) !== info.size)) ||
          (info.size === 0 && header !== undefined && header !== '0')) throw new Error('INCOMPLETE');
        check();
        const previous = publications.get(target) ?? Promise.resolve();
        const publication = previous.catch(() => undefined).then(async () => {
          check();
          const existing = await FileSystem.getInfoAsync(target);
          check();
          if (existing.exists && !await complete(target, attachment)) await FileSystem.deleteAsync(target, { idempotent: true });
          const ready = await FileSystem.getInfoAsync(target);
          if (!ready.exists) {
            await FileSystem.deleteAsync(completionMarker(target), { idempotent: true });
            check();
            await FileSystem.moveAsync({ from: partial, to: target });
            try {
              const published = await FileSystem.getInfoAsync(target);
              if (!published.exists || published.isDirectory || published.size !== info.size) throw new Error('INCOMPLETE');
              await FileSystem.writeAsStringAsync(completionMarker(target), expectedMarker(published, attachment));
            } catch (error) {
              await FileSystem.deleteAsync(target, { idempotent: true });
              throw error;
            }
          }
          check();
        });
        publications.set(target, publication);
        try { await publication; } finally { if (publications.get(target) === publication) publications.delete(target); }
        return target;
      } finally {
        await transfer.drain();
        await FileSystem.deleteAsync(partial, { idempotent: true });
      }
    });
  } finally { unregister(); }
}
