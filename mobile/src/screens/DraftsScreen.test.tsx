import { Alert } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { UnifoldClient } from '@unifold/shared';

import { setMobileLocale } from '../i18n/mobileI18n';
import { ThemeContext } from '../theme/ThemeProvider';
import { light } from '../theme/tokens';
import { DraftsScreen } from './DraftsScreen';

jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);
jest.mock('lucide-react-native', () => ({ ArrowLeft: () => null, Trash2: () => null }));
setMobileLocale('zh-CN');
afterEach(() => { jest.restoreAllMocks(); onlineManager.setOnline(true); });

const theme = { mode: 'light' as const, scheme: 'light' as const, colors: light, reduceMotion: false, setMode: jest.fn() };
const drafts = [
  { id: 'd1', user_id: 'u', account_id: 'a1', in_reply_to_message_id: '', to: [], cc: [], bcc: [], subject: '预算', body_text: '下周', body_html: '', created_at: 1, updated_at: 1 },
  { id: 'd2', user_id: 'u', account_id: 'a2', in_reply_to_message_id: '', to: [], cc: [], bcc: [], subject: '发票', body_text: '附件', body_html: '', created_at: 1, updated_at: 1 },
];

function client(): UnifoldClient {
  return {
    listDrafts: jest.fn(async () => ({ drafts, total: 2 })),
    listAccounts: jest.fn(async () => ({ accounts: [
      { id: 'a1', email_address: 'one@example.test', display_name: '' },
      { id: 'a2', email_address: 'two@example.test', display_name: '' },
    ], total: 2 })),
    deleteDraft: jest.fn(async (id: string) => ({ deleted: true as const, id })),
  } as unknown as UnifoldClient;
}

async function screen(api: UnifoldClient, onEdit = jest.fn()) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = await render(<SafeAreaProvider><ThemeContext.Provider value={theme}><QueryClientProvider client={queryClient}><DraftsScreen client={api} onBack={jest.fn()} onEdit={onEdit} /></QueryClientProvider></ThemeContext.Provider></SafeAreaProvider>);
  return { view, onEdit };
}

it('shows app drafts separately, filters by account and resumes the selected draft', async () => {
  const api = client();
  const { view, onEdit } = await screen(api);
  await waitFor(() => expect(view.getByTestId('draft-open-d1')).toBeTruthy());
  expect(view.getByText('已保存的写信内容；邮箱文件夹里的远端草稿另行查看。')).toBeTruthy();
  await fireEvent.press(view.getAllByText('two@example.test')[0]!);
  expect(view.queryByTestId('draft-open-d1')).toBeNull();
  await fireEvent.press(view.getByTestId('draft-open-d2'));
  expect(onEdit).toHaveBeenCalledWith('d2');
});

it('requires explicit destructive confirmation before deleting a draft', async () => {
  const api = client();
  const alert = jest.spyOn(Alert, 'alert');
  const { view } = await screen(api);
  await waitFor(() => expect(view.getByTestId('draft-delete-d1')).toBeTruthy());
  await fireEvent.press(view.getByTestId('draft-delete-d1'));
  expect(api.deleteDraft).not.toHaveBeenCalled();
  const buttons = alert.mock.calls[0]?.[2] as Array<{ text: string; onPress?: () => void }>;
  await act(async () => { buttons.find((button) => button.text === '删除')?.onPress?.(); });
  await waitFor(() => expect(api.deleteDraft).toHaveBeenCalledWith('d1'));
});

it('keeps failed deletion retryable, prevents duplicate requests and removes success despite stale refresh', async () => {
  const api = client();
  let rejectDelete!: (error: Error) => void;
  jest.mocked(api.deleteDraft).mockImplementationOnce(() => new Promise((_, reject) => { rejectDelete = reject; }));
  const alert = jest.spyOn(Alert, 'alert');
  const { view } = await screen(api);
  await waitFor(() => expect(view.getByTestId('draft-delete-d1')).toBeTruthy());
  await fireEvent.press(view.getByTestId('draft-delete-d1'));
  const confirm = alert.mock.calls[0]?.[2]?.find((button) => button.style === 'destructive')?.onPress;
  expect(confirm).toBeDefined();
  await act(async () => { confirm?.(); confirm?.(); });
  expect(api.deleteDraft).toHaveBeenCalledTimes(1);
  await act(async () => { rejectDelete(new Error('fake delete failure')); });
  await waitFor(() => expect(view.getByText('删除草稿失败，请重试')).toBeTruthy());
  expect(view.getByTestId('draft-open-d1')).toBeTruthy();
  expect(api.listDrafts).toHaveBeenCalledTimes(1);
  await fireEvent.press(view.getByTestId('draft-delete-d1'));
  expect(alert).toHaveBeenCalledTimes(2);
  await act(async () => { alert.mock.calls[1]?.[2]?.find((button) => button.style === 'destructive')?.onPress?.(); });
  await waitFor(() => expect(api.listDrafts).toHaveBeenCalledTimes(2));
  expect(api.deleteDraft).toHaveBeenCalledTimes(2);
  // The fake list returns stale data: the confirmed deletion must remain removed.
  await waitFor(() => expect(view.queryByTestId('draft-open-d1')).toBeNull());
  expect(view.getByTestId('draft-open-d2')).toBeTruthy();
  expect(view.queryByText('删除草稿失败，请重试')).toBeNull();
});

it('disables offline deletion and guards confirmation opened before disconnect', async () => {
  const api = client();
  const alert = jest.spyOn(Alert, 'alert');
  const { view } = await screen(api);
  await waitFor(() => expect(view.getByTestId('draft-delete-d1')).toBeTruthy());
  await fireEvent.press(view.getByTestId('draft-delete-d1'));
  await act(async () => { onlineManager.setOnline(false); });
  expect(view.getByText('归档、发送等操作需要联网，恢复网络后再试。')).toBeTruthy();
  await fireEvent.press(view.getByTestId('draft-delete-d1'));
  expect(alert).toHaveBeenCalledTimes(1);
  await act(async () => { alert.mock.calls[0]?.[2]?.find((button) => button.style === 'destructive')?.onPress?.(); });
  expect(api.deleteDraft).not.toHaveBeenCalled();
  expect(view.getByTestId('draft-open-d1')).toBeTruthy();
});
