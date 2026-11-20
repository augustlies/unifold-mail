import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { View } from 'react-native';
import * as Sharing from 'expo-sharing';
import type { AttachmentMeta, UnifoldClient } from '@unifold/shared';

import { AttachmentList } from './AttachmentList';
import { attachmentCacheScope } from '../offline/attachmentCache';
import { useAuthStore } from '../auth/authStore';
import { ThemeContext } from '../theme/ThemeProvider';
import { light } from '../theme/tokens';

jest.mock('lucide-react-native', () => ({ Download: () => null, Paperclip: () => null }));
jest.mock('expo-sharing', () => ({ isAvailableAsync: jest.fn(async () => true), shareAsync: jest.fn(async () => undefined) }));
const mockAttachmentFiles = new Map<string, { exists: boolean; isDirectory: boolean; size: number }>();
const mockAttachmentMarkers = new Map<string, string>();
jest.mock('expo-file-system/legacy', () => ({
  cacheDirectory: 'file:///cache/', makeDirectoryAsync: jest.fn(async () => undefined),
  getInfoAsync: jest.fn(async (path: string) => mockAttachmentFiles.get(path) ?? { exists: false, isDirectory: false, size: 0 }),
  deleteAsync: jest.fn(async (path: string) => { mockAttachmentFiles.delete(path); mockAttachmentMarkers.delete(path); }),
  readAsStringAsync: jest.fn(async (path: string) => { const value = mockAttachmentMarkers.get(path); if (value === undefined) throw new Error('missing marker'); return value; }),
  writeAsStringAsync: jest.fn(async (path: string, value: string) => { mockAttachmentMarkers.set(path, value); }),
  moveAsync: jest.fn(async ({ from, to }: { from: string; to: string }) => {
    const info = mockAttachmentFiles.get(from);
    if (info) mockAttachmentFiles.set(to, info);
    mockAttachmentFiles.delete(from);
  }),
  createDownloadResumable: jest.fn(),
}));
jest.mock('../auth/secureSession', () => ({ loadStoredSession: jest.fn(async () => ({ serverUrl: 'https://mail.example.test', username: 'ada', accessToken: 'current' })) }));

const theme = { mode: 'light' as const, scheme: 'light' as const, colors: light, reduceMotion: false, setMode: jest.fn() };
const attachment = { id: 'att-1', filename: 'report.pdf', content_type: 'application/pdf', size_bytes: 24 } as AttachmentMeta;
const api = { attachmentDownloadUrl: jest.fn(() => 'https://mail.example.test/file') } as unknown as UnifoldClient;
const fs = jest.requireMock<{ createDownloadResumable: jest.Mock; deleteAsync: jest.Mock }>('expo-file-system/legacy');

const originalAuthState = useAuthStore.getState();
afterEach(() => { useAuthStore.setState(originalAuthState, true); });

beforeEach(() => {
  jest.clearAllMocks();
  mockAttachmentFiles.clear();
  mockAttachmentMarkers.clear();
  useAuthStore.setState({ phase: 'authenticated', serverUrl: 'https://mail.example.test', username: 'ada', client: api });
});

async function renderList() {
  return render(<ThemeContext.Provider value={theme}><View><AttachmentList attachments={[attachment]} client={api} /></View></ThemeContext.Provider>);
}

it('publishes a complete download and reuses the scoped cache on the next open', async () => {
  const create = fs.createDownloadResumable;
  create.mockImplementation((_url: string, target: string) => ({
    downloadAsync: async () => {
      mockAttachmentFiles.set(target, { exists: true, isDirectory: false, size: 24 });
      return { uri: target, status: 200, headers: { 'Content-Length': '24' } };
    }, cancelAsync: async () => undefined,
  }));
  const screen = await renderList();
  await fireEvent.press(screen.getByTestId('attachment-att-1'));
  await waitFor(() => expect(Sharing.shareAsync).toHaveBeenCalledWith(expect.stringContaining('/att-1/report.pdf'), expect.any(Object)));
  expect(create).toHaveBeenCalledTimes(1);
  (Sharing.shareAsync as jest.Mock).mockClear();
  await fireEvent.press(screen.getByTestId('attachment-att-1'));
  await waitFor(() => expect(Sharing.shareAsync).toHaveBeenCalledWith(expect.stringContaining('/att-1/report.pdf'), expect.any(Object)));
  expect(create).toHaveBeenCalledTimes(1);
});

it('shows transfer progress and cancels by removing the partial file', async () => {
  let rejectDownload!: (cause: Error) => void;
  let report!: (event: { totalBytesExpectedToWrite: number; totalBytesWritten: number }) => void;
  const cancelAsync = jest.fn(async () => { rejectDownload(new Error('cancel')); });
  fs.createDownloadResumable.mockImplementation((_url: string, _target: string, _options: unknown, progress: typeof report) => {
    report = progress;
    return { cancelAsync, downloadAsync: () => new Promise((_resolve, reject) => { rejectDownload = reject; }) };
  });
  const screen = await renderList();
  await fireEvent.press(screen.getByTestId('attachment-att-1'));
  await waitFor(() => expect(screen.getByTestId('attachment-cancel-att-1')).toBeTruthy());
  report({ totalBytesExpectedToWrite: 100, totalBytesWritten: 50 });
  await waitFor(() => expect(screen.getByText('50%')).toBeTruthy());
  await fireEvent.press(screen.getByTestId('attachment-cancel-att-1'));
  expect(cancelAsync).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(fs.deleteAsync).toHaveBeenCalled());
  expect(Sharing.shareAsync).not.toHaveBeenCalled();
});


it('does not share after logout while availability permission is pending', async () => {
  const SharingMock = Sharing.isAvailableAsync as jest.Mock;
  let resolveAvailability!: (ready: boolean) => void;
  SharingMock.mockImplementationOnce(() => new Promise((resolve) => { resolveAvailability = resolve; }));
  const scope = attachmentCacheScope('https://mail.example.test', 'ada');
  const finalPath = `file:///cache/attachments-v2/${scope}/att-1/report.pdf`;
  mockAttachmentFiles.set(finalPath, { exists: true, isDirectory: false, size: 24 });
  mockAttachmentMarkers.set(`${finalPath}.complete`, `unifold-attachment-v1:${attachment.encoding}:24:24`);
  const screen = await renderList();
  await fireEvent.press(screen.getByTestId('attachment-att-1'));
  await waitFor(() => expect(SharingMock).toHaveBeenCalledTimes(1));
  useAuthStore.setState({ phase: 'anonymous', client: null });
  await act(async () => { resolveAvailability(true); });
  expect(Sharing.shareAsync).not.toHaveBeenCalled();
});
