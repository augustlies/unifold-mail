import { t } from '../i18n/mobileI18n';
import { Linking } from 'react-native';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { UnifoldClient } from '@unifold/shared';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { useAuthStore } from '../auth/authStore';
import { clearSnackbars, showSnackbar } from '../components/SnackbarHost';
import { RootNavigator } from './RootNavigator';

jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);
jest.mock('react-native-webview', () => ({ WebView: () => null }));
jest.mock('../notifications/mobileNotifications', () => ({}));
jest.mock('lucide-react-native', () => new Proxy({}, { get: () => () => null }));
jest.mock('../screens/MailboxHomeScreen', () => {
  const { Pressable, View } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    MailboxHomeScreen: (props: { onCompose: () => void; onSearch: () => void; onOpenOtp: () => void; onOpenMailbox: (selection: { accountId: null; folderRole: string }) => void }) => (
      <View><Pressable testID="to-compose" onPress={props.onCompose} /><Pressable testID="to-search" onPress={() => props.onSearch()} />
        <Pressable testID="to-otp" onPress={props.onOpenOtp} /><Pressable testID="to-mailbox" onPress={() => props.onOpenMailbox({ accountId: null, folderRole: 'inbox' })} /></View>
    ),
  };
});

const client = {
  listAccounts: async () => ({ accounts: [] }),
  listApprovals: async () => ({ approvals: [] }),
  listOAuth2Providers: async () => ({ providers: [] }),
  listVerificationCodes: async () => ({ codes: [] }),
  listMessages: jest.fn(async () => ({ messages: [], next_cursor: '' })),
  getThread: async () => ({ messages: [] }),
} as unknown as UnifoldClient;

async function openApp() {
  useAuthStore.setState({ phase: 'authenticated', client });
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(<QueryClientProvider client={cache}><SafeAreaProvider><RootNavigator /></SafeAreaProvider></QueryClientProvider>);
}
afterEach(() => { clearSnackbars(); useAuthStore.setState({ phase: 'checking', client: null }); });

it('opens the root AddAccount wizard from the Settings accounts section', async () => {
  const view = await openApp();
  await fireEvent.press(await view.findByRole('tab', { name: t('mobile.nav.me') }));
  await fireEvent.press(await view.findByTestId('settings-section-accounts'));
  await fireEvent.press(await view.findByTestId('accounts-add-empty'));
  expect(await view.findByTestId('add-account-screen')).toBeTruthy();
});

it.each([
  ['to-compose', 'compose-screen'],
  ['to-search', 'search-screen'],
  ['to-otp', 'otp-list-screen'],
  ['to-mailbox', 'inbox-screen'],
  ['settings-section-storage', 'cache-clear'],
])('renders one Snackbar inside the same native screen as %s', async (trigger, screen) => {
  const view = await openApp();
  if (trigger.startsWith('settings-')) await fireEvent.press(view.getByRole('tab', { name: t('mobile.nav.me') }));
  await fireEvent.press(await view.findByTestId(trigger));
  const content = await view.findByTestId(screen);
  await act(async () => { showSnackbar({ message: 'fake feedback' }); });
  const snackbar = await view.findByTestId('snackbar');
  const nativeScreen = (node: typeof content) => {
    let current: typeof content | null = node;
    while (current && String(current.type) !== 'RNSScreen') current = current.parent;
    return current;
  };
  expect(nativeScreen(content)).not.toBeNull();
  expect(nativeScreen(snackbar)).toBe(nativeScreen(content));
  expect(view.getAllByTestId('snackbar', { includeHiddenElements: true })).toHaveLength(1);
});

it.each([
  ['unifold://gateway', 'settings-screen'],
  ['unifold://inbox', 'to-mailbox'],
  ['unifold://inbox?accountId=acc-1&folder=sent', 'inbox-screen'],
  ['unifold://inbox?folder=custom-folder', 'inbox-screen'],
])('兼容深链 %s 并保留目录返回语义', async (url, screen) => {
  const initialUrl = jest.spyOn(Linking, 'getInitialURL').mockResolvedValue(url);
  try {
    const view = await openApp();
    expect(await view.findByTestId(screen)).toBeTruthy();
    if (screen === 'inbox-screen') {
      await waitFor(() => expect(client.listMessages).toHaveBeenLastCalledWith(expect.objectContaining(url.includes('custom-folder')
        ? { folderRole: 'inbox', folderId: 'custom-folder' } : { accountId: 'acc-1', folderRole: 'sent' })));
      await fireEvent.press(view.getByTestId('inbox-back'));
      expect(await view.findByTestId('to-mailbox')).toBeTruthy();
    }
  } finally { initialUrl.mockRestore(); }
});

it('已切到我的后，同为 inbox 路径的热深链仍切回目录并打开指定列表', async () => {
  const initialUrl = jest.spyOn(Linking, 'getInitialURL').mockResolvedValue('unifold://inbox');
  let sendUrl: ((event: { url: string }) => void) | undefined;
  const subscription = jest.spyOn(Linking, 'addEventListener').mockImplementation((_type, listener) => {
    sendUrl = listener; return { remove: jest.fn() };
  });
  try {
    const view = await openApp();
    await fireEvent.press(await view.findByRole('tab', { name: t('mobile.nav.me') }));
    expect(await view.findByTestId('settings-screen')).toBeTruthy();
    expect(sendUrl).toBeDefined();
    await act(async () => { sendUrl?.({ url: 'unifold://inbox?accountId=acc-2&folder=junk' }); });
    expect(await view.findByTestId('inbox-screen')).toBeTruthy();
    await waitFor(() => expect(client.listMessages).toHaveBeenLastCalledWith(expect.objectContaining({ accountId: 'acc-2', folderRole: 'junk' })));
    await fireEvent.press(view.getByTestId('inbox-back'));
    expect(await view.findByTestId('to-mailbox')).toBeTruthy();
    expect(view.getByRole('tab', { name: t('mobile.nav.mail') }).props.accessibilityState.selected).toBe(true);
  } finally { initialUrl.mockRestore(); subscription.mockRestore(); }
});
