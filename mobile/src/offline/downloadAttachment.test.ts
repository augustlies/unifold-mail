import { cacheScopeId } from './cacheScope';
import * as FileSystem from 'expo-file-system/legacy';
import type { AttachmentMeta, UnifoldClient } from '@unifold/shared';
import { attachmentTransfer, downloadAttachment, safeAttachmentFileName } from './downloadAttachment';

const mockFiles = new Map<string, { size: number; isDirectory: boolean }>();
const mockMarkers = new Map<string, string>();
let mockStatus = 200;
let mockContentLength: string | undefined = '24';
let mockDownloadCount = 0;
let mockNextSize = 24;
let mockCancelDownload = false;

jest.mock('expo-file-system/legacy', () => ({
  cacheDirectory: 'file:///cache/',
  makeDirectoryAsync: jest.fn(async (path: string) => { mockFiles.set(path, { size: 0, isDirectory: true }); }),
  getInfoAsync: jest.fn(async (path: string) => {
    const item = mockFiles.get(path);
    return item ? { exists: true, size: item.size, isDirectory: item.isDirectory } : { exists: false, size: 0, isDirectory: false };
  }),
  deleteAsync: jest.fn(async (path: string) => { mockFiles.delete(path); mockMarkers.delete(path); }),
  readAsStringAsync: jest.fn(async (path: string) => {
    const value = mockMarkers.get(path);
    if (value === undefined) throw new Error('missing marker');
    return value;
  }),
  writeAsStringAsync: jest.fn(async (path: string, value: string) => { mockMarkers.set(path, value); }),
  moveAsync: jest.fn(async ({ from, to }: { from: string; to: string }) => {
    const item = mockFiles.get(from);
    if (!item) throw new Error('missing staging file');
    mockFiles.set(to, item); mockFiles.delete(from);
  }),
  createDownloadResumable: jest.fn((_url: string, path: string, _options: unknown, progress: (value: unknown) => void) => ({
    cancelAsync: jest.fn(async () => { mockCancelDownload = true; }),
    downloadAsync: jest.fn(async () => {
      mockDownloadCount += 1;
      if (mockCancelDownload) return null;
      mockFiles.set(path, { size: mockNextSize, isDirectory: false });
      progress({ totalBytesExpectedToWrite: mockNextSize, totalBytesWritten: mockNextSize });
      return { uri: path, status: mockStatus === 401 && mockDownloadCount > 1 ? 200 : mockStatus, headers: mockContentLength === undefined ? {} : { 'Content-Length': mockContentLength } };
    }),
  })),
}));

const attachment = { id: 'a/1', filename: '报告📎.pdf', size_bytes: 24 } as AttachmentMeta;
const session = { serverUrl: 'https://mail.test', username: 'Ada', accessToken: 'old' };
const client = { attachmentDownloadUrl: () => 'https://mail.test/a', refreshNativeDownloadToken: jest.fn(async () => 'fresh') } as unknown as UnifoldClient;
const run = (transfer = attachmentTransfer(), valid = () => true, item = attachment) =>
  downloadAttachment(item, client, session, transfer, valid, () => undefined);

beforeEach(() => {
  mockFiles.clear(); mockMarkers.clear(); mockStatus = 200; mockContentLength = '24'; mockDownloadCount = 0; mockNextSize = 24; mockCancelDownload = false;
  jest.clearAllMocks();
});

it('reuses only a complete cached file and replaces a partial final file via staging', async () => {
  const path = 'file:///cache/attachments-v2/';
  await expect(run()).resolves.toContain('报告📎.pdf');
  await expect(run()).resolves.toContain('报告📎.pdf');
  expect(mockDownloadCount).toBe(1);
  mockFiles.set([...mockFiles.keys()].find((key) => key.endsWith('报告📎.pdf'))!, { size: 8, isDirectory: false });
  await expect(run()).resolves.toContain('报告📎.pdf');
  expect(mockDownloadCount).toBe(2);
  expect([...mockFiles.keys()].some((key) => key.endsWith('.part'))).toBe(false);
  expect(path.length).toBeGreaterThan(0);
});

it('refreshes once on 401 using the shared client and retries successfully', async () => {
  mockStatus = 401;
  await expect(run()).resolves.toContain('.pdf');
  expect(client.refreshNativeDownloadToken).toHaveBeenCalledTimes(1);
  expect(mockDownloadCount).toBe(2);
});

it('rejects 403 and mismatched lengths and removes every partial file', async () => {
  mockStatus = 403;
  await expect(run()).rejects.toThrow();
  expect([...mockFiles.keys()].some((key) => key.endsWith('.part'))).toBe(false);
  mockStatus = 200; mockContentLength = '23';
  await expect(run()).rejects.toThrow();
  expect([...mockFiles.keys()].some((key) => key.endsWith('.part'))).toBe(false);
});

it('cancels on session invalidation and never publishes a late result', async () => {
  const transfer = attachmentTransfer();
  const validity = jest.fn(() => true);
  const pending = run(transfer, validity);
  validity.mockImplementation(() => false);
  await expect(pending).rejects.toThrow();
  expect([...mockFiles.keys()].some((key) => key.endsWith('.part'))).toBe(false);
});

it('bounds UTF-8 filename bytes while preserving the extension', () => {
  const name = safeAttachmentFileName('表情😀'.repeat(100) + '.tar.gz', 'attachment');
  expect(unescape(encodeURIComponent(name)).length).toBeLessThanOrEqual(220);
  expect(name.endsWith('.gz')).toBe(true);
});

it('publishes one complete path under concurrent taps and removes the second staging file', async () => {
  const [first, second] = await Promise.all([run(), run()]);
  expect(first).toBe(second);
  expect(mockDownloadCount).toBe(2);
  expect([...mockFiles.keys()].filter((key) => key.endsWith('报告📎.pdf'))).toHaveLength(1);
  expect([...mockFiles.keys()].some((key) => key.endsWith('.part'))).toBe(false);
});

it('treats explicit cancellation as normal rejected work without publishing', async () => {
  const transfer = attachmentTransfer();
  transfer.cancel();
  await expect(run(transfer)).rejects.toThrow();
  expect([...mockFiles.keys()].some((key) => key.endsWith('.pdf'))).toBe(false);
});

it('publishes and reuses a known zero-byte attachment with a matching zero length', async () => {
  mockContentLength = '0'; mockNextSize = 0;
  const zero = { ...attachment, size_bytes: 0 };
  const published = await run(attachmentTransfer(), () => true, zero);
  expect(published).toContain('/报告📎.pdf');
  await expect(run(attachmentTransfer(), () => true, zero)).resolves.toBe(published);
  expect(mockDownloadCount).toBe(1);
});

it.each(['base64', 'quoted-printable'] as const)('accepts decoded %s of a different size without a Content-Length header', async (encoding) => {
  mockNextSize = 5;
  mockContentLength = undefined;
  const encoded = { ...attachment, encoding, size_bytes: 12 };
  const published = await run(attachmentTransfer(), () => true, encoded);
  await expect(run(attachmentTransfer(), () => true, encoded)).resolves.toBe(published);
  expect(mockDownloadCount).toBe(1);
  expect(mockMarkers.size).toBe(1);
});

it('does not trust a pre-existing non-empty cache file without a successful publication marker', async () => {
  const target = `file:///cache/attachments-v2/${cacheScopeId(session)}/a%2F1/报告📎.pdf`;
  mockFiles.set(target, { size: 24, isDirectory: false });
  await expect(run()).resolves.toBe(target);
  expect(mockDownloadCount).toBe(1);
  expect(mockMarkers.size).toBe(1);
});

it('drains every native cancellation even when cancel is called repeatedly', async () => {
  let finishFirst!: () => void;
  let finishSecond!: () => void;
  const firstCancel = jest.fn(() => new Promise<void>((resolve) => { finishFirst = resolve; }));
  const secondCancel = jest.fn(() => new Promise<void>((resolve) => { finishSecond = resolve; }));
  const transfer = attachmentTransfer();
  transfer.setTask({ cancelAsync: firstCancel } as never);
  transfer.cancel(); transfer.cancel();
  transfer.setTask({ cancelAsync: secondCancel } as never);
  let drained = false;
  const pending = transfer.drain().then(() => { drained = true; });
  expect(firstCancel).toHaveBeenCalledTimes(1);
  expect(secondCancel).toHaveBeenCalledTimes(1);
  finishFirst();
  await Promise.resolve();
  expect(drained).toBe(false);
  finishSecond();
  await pending;
  expect(drained).toBe(true);
});
