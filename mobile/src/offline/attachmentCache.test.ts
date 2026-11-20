import * as FileSystem from 'expo-file-system/legacy';
import { attachmentCacheScope, clearAttachmentCache, registerAttachmentCancellation, writeCachedAttachment } from './attachmentCache';
import { cacheScopeId } from './cacheScope';

it('shares normalized server identity but preserves case-sensitive user identity', () => {
  expect(attachmentCacheScope('https://mail.example.test/', 'Ada')).toBe(cacheScopeId({ serverUrl: 'https://mail.example.test/', username: 'Ada' }));
  expect(attachmentCacheScope('https://MAIL.example.test', 'Ada')).toBe(cacheScopeId({ serverUrl: 'https://MAIL.example.test', username: 'Ada' }));
  expect(attachmentCacheScope('https://mail.example.test', 'Ada')).not.toBe(attachmentCacheScope('https://mail.example.test', 'ada'));
  expect(attachmentCacheScope('https://mail.example.test', 'ada')).not.toBe(attachmentCacheScope('https://mail.example.test', 'grace'));
  expect(attachmentCacheScope('https://mail.example.test', 'ada')).not.toBe(attachmentCacheScope('https://other.example.test', 'ada'));
});

jest.mock('expo-file-system/legacy', () => ({ cacheDirectory: 'file:///cache/', deleteAsync: jest.fn(async () => {}) }));

it('cancels in-flight work before draining, then allows a later download', async () => {
  let finish!: () => void;
  const write = jest.fn((root: string) => new Promise<string>((resolve) => { finish = () => resolve(`${root}old`); }));
  const stale = writeCachedAttachment(write);
  await Promise.resolve();
  expect(write).toHaveBeenCalledWith('file:///cache/attachments-v2/', expect.any(Function));
  let cancelled = false;
  const unregister = registerAttachmentCancellation(() => { cancelled = true; });
  const cleared = clearAttachmentCache();
  expect(cancelled).toBe(true);
  unregister();
  const next = writeCachedAttachment(async (root) => `${root}fresh`);
  expect(FileSystem.deleteAsync).not.toHaveBeenCalled();
  finish();
  await expect(stale).rejects.toThrow('cleared');
  await cleared;
  expect(FileSystem.deleteAsync).toHaveBeenCalledWith('file:///cache/attachments/', { idempotent: true });
  await expect(next).resolves.toBe('file:///cache/attachments-v2/fresh');
});
