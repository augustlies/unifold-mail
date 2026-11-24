import { fireEvent, waitFor } from '@testing-library/react-native';
import { t, setMobileLocale } from '../i18n/mobileI18n';
import { fakeClient, makeMessage, renderInbox } from './inboxTestFixtures';
// SafeAreaProvider 依赖原生模块，测试里用官方 jest mock 提供固定的 insets / frame。
jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);
// lucide 只发 ESM，jest 默认不转 node_modules；图标不参与断言，全部替换成空组件。
jest.mock('lucide-react-native', () => ({
  ChevronUp: () => null,

  Archive: () => null,
  ArrowLeft: () => null,
  CheckCircle2: () => null,
  ChevronDown: () => null,
  FileText: () => null,
  Folder: () => null,
  Inbox: () => null,
  KeyRound: () => null,
  Mail: () => null,
  MailOpen: () => null,
  Paperclip: () => null,
  Pencil: () => null,
  Search: () => null,
  Send: () => null,
  ShieldAlert: () => null,
  Star: () => null,
  Trash2: () => null,
  X: () => null,
}));
// 收件箱点行后要内嵌阅读页，阅读页连带载入原生 WebView；jest 里没有原生模块，换成假实现。
jest.mock('react-native-webview', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  const RN = jest.requireActual<typeof import('react-native')>('react-native');
  return { WebView: (props: Record<string, unknown>) => React.createElement(RN.View, props) };
});


beforeEach(() => setMobileLocale('zh-CN'));

it('日期分组、单排互斥筛选与星标切换', async () => {
  const fake = fakeClient([makeMessage({ id: 'm1', is_read: false })]);
  const view = await renderInbox(fake);
  expect(await view.findByTestId('inbox-group-today')).toBeTruthy();
  expect(view.queryByTestId('home-quick-all')).toBeNull();
  expect(view.queryByTestId('inbox-app-drafts')).toBeNull();
  await fireEvent.press(view.getByTestId('message-star-m1'), { stopPropagation: jest.fn() });
  await waitFor(() => expect(fake.batchAction).toHaveBeenCalledWith(['m1'], 'star'));
  await waitFor(() => expect(view.getByTestId('message-star-m1').props.accessibilityState.selected).toBe(true));
  await fireEvent.press(view.getByTestId('message-star-m1'), { stopPropagation: jest.fn() });
  await waitFor(() => expect(fake.batchAction).toHaveBeenLastCalledWith(['m1'], 'unstar'));
  await fireEvent.press(view.getByRole('button', { name: t('mail.smart.important') }));
  await waitFor(() => expect(fake.listMessages).toHaveBeenLastCalledWith(expect.objectContaining({ category: 'important' })));
  await fireEvent.press(view.getByRole('button', { name: t('mobile.home.unread') }));
  await waitFor(() => {
    const params = fake.listMessages.mock.calls.at(-1)?.[0];
    expect(params).toMatchObject({ unreadOnly: true });
    expect(params).not.toHaveProperty('category');
  });
  await fireEvent.press(view.getByRole('button', { name: t('mobile.inbox.categoryAll') }));
  await waitFor(() => expect(view.getByRole('button', { name: t('mobile.inbox.categoryAll') }).props.accessibilityState.selected).toBe(true));
});

it.each(['sent', 'archive', 'starred', 'trash'])('%s 范围完全隐藏微条', async (folderRole) => {
  const view = await renderInbox(fakeClient(), { initialSelection: { accountId: null, folderRole } });
  await waitFor(() => expect(view.getByTestId('inbox-list')).toBeTruthy());
  expect(view.queryByRole('button', { name: t('mobile.inbox.categoryAll') })).toBeNull();
});

it('目录未读范围隐藏微条', async () => {
  const view = await renderInbox(fakeClient(), { initialSelection: { accountId: null, folderRole: 'inbox', unreadOnly: true } });
  await view.findByTestId('message-row-m1');
  expect(view.queryByRole('button', { name: t('mobile.home.unread') })).toBeNull();
});

it('单账号默认展开，独立折叠按钮不切换范围', async () => {
  const fake = fakeClient(); const view = await renderInbox(fake);
  await view.findByTestId('message-row-m1');
  await fireEvent.press(view.getByTestId('inbox-switch'));
  expect(await view.findByTestId('account-sheet-folder-a1-sent')).toBeTruthy();
  const calls = fake.listMessages.mock.calls.length;
  await fireEvent.press(view.getByTestId('account-sheet-toggle-a1'));
  expect(view.queryByTestId('account-sheet-folder-a1-sent')).toBeNull();
  expect(fake.listMessages).toHaveBeenCalledTimes(calls);
  await fireEvent.press(view.getByTestId('account-sheet-toggle-a1'));
  expect(await view.findByTestId('account-sheet-folder-a1-sent')).toBeTruthy();
});

it('多账号仅展开选中的账号，其他账号可独立展开', async () => {
  const fake = fakeClient();
  const account = (await fake.client.listAccounts()).accounts[0]!;
  jest.spyOn(fake.client, 'listAccounts').mockResolvedValue({ accounts: [account, { ...account, id: 'a2' }], total: 2 });
  const view = await renderInbox(fake, { initialSelection: { accountId: 'a1', folderRole: 'inbox' } });
  await view.findByTestId('message-row-m1');
  await fireEvent.press(view.getByTestId('inbox-switch'));
  expect(await view.findByTestId('account-sheet-folder-a1-sent')).toBeTruthy();
  expect(view.queryByTestId('account-sheet-folder-a2-sent')).toBeNull();
  await fireEvent.press(view.getByTestId('account-sheet-toggle-a2'));
  expect(await view.findByTestId('account-sheet-folder-a2-sent')).toBeTruthy();
  expect(view.getByTestId('account-sheet-folder-a1-sent')).toBeTruthy();
});
