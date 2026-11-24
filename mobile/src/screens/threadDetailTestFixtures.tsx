import { act, render } from '@testing-library/react-native';
import { m3Light, m3Dark } from '../theme/m3Tokens';
import type { ComponentType } from 'react';
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { type AttachmentMeta, type MessageDetail, type UnifoldClient } from '@unifold/shared';
import { SnackbarHost, clearSnackbars } from '../components/SnackbarHost';
import { useAuthStore } from '../auth/authStore';
import { setMobileLocale } from '../i18n/mobileI18n';
import { ThemeContext, type ThemeContextValue } from '../theme/ThemeProvider';
import { dark, light } from '../theme/tokens';

export const mockAttachmentFiles = new Map<string, { exists: boolean; isDirectory: boolean; size: number }>();
export const mockAttachmentMarkers = new Map<string, string>();
export const originalAuthState = useAuthStore.getState();
export const LIGHT: ThemeContextValue = { mode: 'light', scheme: 'light', colors: light, m3Colors: m3Light, reduceMotion: false, setMode: () => {} };
export const DARK: ThemeContextValue = { mode: 'dark', scheme: 'dark', colors: dark, m3Colors: m3Dark, reduceMotion: false, setMode: () => {} };
setMobileLocale('zh-CN');

export function makeDetail(id: string, overrides: Partial<MessageDetail> = {}, message: Partial<MessageDetail['message']> = {}): MessageDetail {
  return { message: {
    id, account_id: 'acc1', thread_id: 't1', subject: '发票与验证码', from_name: 'Ada', from_address: 'ada@example.test',
    to_json: '[{"name":"收件人","address":"me@example.test"}]', cc_json: '', bcc_json: '', snippet: `摘要 ${id}`,
    is_read: true, is_starred: false, is_answered: false, is_draft: false, has_attachments: false, attachment_names: '',
    size_bytes: 1024, sent_at: 1_700_000_000, received_at: 1_700_000_000, folder_id: 'f-inbox', ...message,
  } as MessageDetail['message'], body_html: '', body_plain: `正文 ${id}`, attachments: [], ...overrides };
}

export const ATTACHMENT: AttachmentMeta = {
  id: 'att1', user_id: 'u1', message_id: 'm3', imap_part_id: '2', filename: '发票.pdf', content_type: 'application/pdf',
  encoding: 'base64', size_bytes: 2048, content_id: '', is_inline: false, local_cache_path: '', last_accessed_at: null, created_at: 0,
};

export function makeClient(messages: MessageDetail[], overrides: Partial<UnifoldClient> = {}): UnifoldClient {
  return {
    getThread: jest.fn(async () => ({ messages })),
    listAccounts: jest.fn(async () => ({ accounts: [{ id: 'acc1', email_address: 'ada@example.test', display_name: 'Ada Mail' }] })),
    listFolders: jest.fn(async () => ({ folders: [
      { id: 'f-inbox', account_id: 'acc1', role: 'inbox', display_name: '收件箱' },
      { id: 'f-archive', account_id: 'acc1', role: 'archive', display_name: '归档' },
      { id: 'f-trash', account_id: 'acc1', role: 'trash', display_name: '废纸篓' },
    ] })),
    batchAction: jest.fn(async () => ({ updated: 1 })),
    recategorizeMessage: jest.fn(async () => ({ message_id: 'm3', target: 'junk', moved: true })),
    attachmentDownloadUrl: jest.fn((id: string) => `https://mail.example.test/api/v1/attachments/${id}/download`),
    refreshNativeDownloadToken: jest.fn(async () => 'fresh-token'),
    ...overrides,
  } as unknown as UnifoldClient;
}

export async function renderThread(Screen: ComponentType<any>, client: UnifoldClient, theme = LIGHT,
  props: Record<string, unknown> = {}, queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  useAuthStore.setState({ phase: 'authenticated', serverUrl: 'https://mail.example.test', username: 'ada', client });
  return render(<ThemeContext.Provider value={theme}><QueryClientProvider client={queryClient}>
    <Screen threadId="t1" client={client} {...props} /><SnackbarHost />
  </QueryClientProvider></ThemeContext.Provider>);
}

export async function resetThreadFixtures() {
  await act(() => onlineManager.setOnline(true));
  clearSnackbars();
  jest.clearAllMocks();
  mockAttachmentFiles.clear();
  mockAttachmentMarkers.clear();
}
