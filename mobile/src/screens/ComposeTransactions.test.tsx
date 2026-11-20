import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Account, Draft, UnifoldClient } from '@unifold/shared';
import { SnackbarHost, clearSnackbars } from '../components/SnackbarHost';
import { setMobileLocale } from '../i18n/mobileI18n';
import { ThemeContext } from '../theme/ThemeProvider';
import { light } from '../theme/tokens';
import { ComposeScreen } from './ComposeScreen';

jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);
jest.mock('@react-navigation/native', () => ({ ...jest.requireActual('@react-navigation/native'), useNavigation: () => ({ dispatch: jest.fn() }), usePreventRemove: jest.fn() }));
jest.mock('lucide-react-native', () => ({ ChevronDown: () => null, FileText: () => null, Send: () => null, X: () => null }));
setMobileLocale('zh-CN');
const theme = { mode: 'light' as const, scheme: 'light' as const, colors: light, reduceMotion: false, setMode: jest.fn() };
const account = { id: 'a', user_id: 'u', email_address: 'me@example.test', display_name: '', color: '#000',
  provider_code: 'custom', auth_type: 'password', imap_host: 'imap.test', imap_port: 993, imap_security: 'tls',
  imap_username: 'me@example.test', send_imap_id: false, receive_only: false, smtp_host: 'smtp.test',
  smtp_port: 465, smtp_security: 'tls', smtp_username: 'me@example.test', key_version: 1, sync_days: 30,
  sync_enabled: true, status: 'active', last_error: '', last_synced_at: 0, created_at: 0, updated_at: 0 } as Account;
const emptyDraft = (body_html = '') => ({ id: 'draft-7', account_id: 'a', user_id: 'u', in_reply_to_message_id: 'reply-7',
  to: ['friend@example.test'], cc: [], bcc: [], subject: 'subject', body_text: '', body_html, created_at: 0, updated_at: 0 } as Draft);
function client(overrides: Record<string, unknown> = {}) {
  return {
    listAccounts: jest.fn(async () => ({ accounts: [account], total: 1 })),
    listDrafts: jest.fn(async () => ({ drafts: [emptyDraft('<p>html only body</p>')], total: 1 })),
    saveDraft: jest.fn(async (request: Record<string, unknown>) => ({ ...emptyDraft(), ...request, id: 'draft-7' })),
    deleteDraft: jest.fn(async () => ({ deleted: true, id: 'draft-7' })),
    sendMessage: jest.fn(async () => ({ sent: true, message_id: 'sent', answered_message_id: '', skipped_append: false })),
    suggestContacts: jest.fn(async () => []), ...overrides,
  } as unknown as UnifoldClient;
}
async function mount(api: UnifoldClient) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  return render(<ThemeContext.Provider value={theme}><QueryClientProvider client={qc}>
    <ComposeScreen mode="new" client={api} onClose={jest.fn()} draftId="draft-7" /><SnackbarHost />
  </QueryClientProvider></ThemeContext.Provider>);
}
beforeEach(() => { clearSnackbars(); jest.clearAllMocks(); });
afterEach(() => jest.useRealTimers());

it('restores HTML-only draft body and preserves its reply relationship when sending', async () => {
  const api = client();
  const view = await mount(api);
  await waitFor(() => expect(view.getByTestId('compose-body').props.value).toContain('html only body'));
  await fireEvent.press(view.getByTestId('compose-send'));
  await waitFor(() => expect(api.sendMessage).toHaveBeenCalledWith(expect.objectContaining({
    draft_id: 'draft-7', in_reply_to_message_id: 'reply-7', body_text: 'html only body',
  })));
});

it('sends latest contents and draft id after the first save resolves', async () => {
  let finish!: (value: Draft) => void;
  const api = client({
    listDrafts: jest.fn(async () => ({ drafts: [], total: 0 })),
    saveDraft: jest.fn(() => new Promise((resolve) => { finish = resolve; })),
  });
  const view = await mount(api);
  await waitFor(() => expect(view.getByTestId('compose-body')).toBeTruthy());
  await fireEvent.changeText(view.getByTestId('compose-body'), 'latest');
  await fireEvent.changeText(view.getByTestId('compose-to'), 'friend@example.test');
  await fireEvent.press(view.getByTestId('compose-save'));
  await waitFor(() => expect(api.saveDraft).toHaveBeenCalledTimes(1));
  await fireEvent.press(view.getByTestId('compose-send'));
  expect(api.sendMessage).not.toHaveBeenCalled();
  await act(async () => { finish(emptyDraft()); });
  await waitFor(() => expect(api.sendMessage).toHaveBeenCalledWith(expect.objectContaining({
    draft_id: 'draft-7', body_text: 'latest', to: ['friend@example.test'],
  })));
});

it('keeps editing and allows another save after send fails', async () => {
  const api = client({ listDrafts: jest.fn(async () => ({ drafts: [], total: 0 })), sendMessage: jest.fn().mockRejectedValue(new Error('offline')) });
  const view = await mount(api);
  await waitFor(() => expect(view.getByTestId('compose-body')).toBeTruthy());
  await fireEvent.changeText(view.getByTestId('compose-to'), 'friend@example.test');
  await fireEvent.changeText(view.getByTestId('compose-body'), 'keep me');
  await fireEvent.press(view.getByTestId('compose-send'));
  await waitFor(() => expect(api.sendMessage).toHaveBeenCalled());
  await fireEvent.changeText(view.getByTestId('compose-body'), 'still editable');
  await fireEvent.press(view.getByTestId('compose-save'));
  await waitFor(() => expect(api.saveDraft).toHaveBeenCalledWith(expect.objectContaining({ body_text: 'still editable' })));
});

it('waits for the final autosave before discard and retries after delete failure', async () => {
  let finish!: (value: Draft) => void;
  const deleteDraft = jest.fn().mockRejectedValueOnce(new Error('failed')).mockResolvedValue({ deleted: true, id: 'draft-7' });
  const api = client({
    listDrafts: jest.fn(async () => ({ drafts: [], total: 0 })),
    saveDraft: jest.fn(() => new Promise((resolve) => { finish = resolve; })),
    deleteDraft,
  });
  const view = await mount(api);
  await waitFor(() => expect(view.getByTestId('compose-body')).toBeTruthy());
  await fireEvent.changeText(view.getByTestId('compose-body'), 'unsaved');
  await waitFor(() => expect(api.saveDraft).toHaveBeenCalledTimes(1), { timeout: 3000 });
  await fireEvent.press(view.getByTestId('compose-close'));
  await waitFor(() => expect(view.getByTestId('compose-exit-dialog')).toBeTruthy());
  await fireEvent.press(view.getByText('放弃'));
  expect(deleteDraft).not.toHaveBeenCalled();
  await act(async () => { finish(emptyDraft()); });
  await waitFor(() => expect(deleteDraft).toHaveBeenCalledTimes(1));
  expect(view.getByTestId('compose-exit-dialog')).toBeTruthy();
  expect(view.getByText('删除草稿失败，请重试')).toBeTruthy();
  await fireEvent.press(view.getByText('放弃'));
  await waitFor(() => expect(deleteDraft).toHaveBeenCalledTimes(2));
});
