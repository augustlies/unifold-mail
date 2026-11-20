import { act, fireEvent, render } from '@testing-library/react-native';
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
    MailboxHomeScreen: (props: { onCompose: () => void; onSearch: () => void; onOpenOtp: () => void; onOpenThread: (id: string) => void }) => (
      <View><Pressable testID="to-compose" onPress={props.onCompose} /><Pressable testID="to-search" onPress={() => props.onSearch()} />
        <Pressable testID="to-otp" onPress={props.onOpenOtp} /><Pressable testID="to-thread" onPress={() => props.onOpenThread('t1')} /></View>
    ),
  };
});

const client = {
  listAccounts: async () => ({ accounts: [] }),
  listApprovals: async () => ({ approvals: [] }),
  listOAuth2Providers: async () => ({ providers: [] }),
  listVerificationCodes: async () => ({ codes: [] }),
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
  await fireEvent.press(await view.findByTestId('nav-tab-settings'));
  await fireEvent.press(await view.findByTestId('settings-section-accounts'));
  await fireEvent.press(await view.findByTestId('accounts-add-empty'));
  expect(await view.findByTestId('add-account-screen')).toBeTruthy();
});

it.each([
  ['to-compose', 'compose-screen'],
  ['to-search', 'search-screen'],
  ['to-otp', 'otp-list-screen'],
  ['to-thread', 'thread-detail'],
  ['settings-section-storage', 'cache-clear'],
])('renders one Snackbar inside the same native screen as %s', async (trigger, screen) => {
  const view = await openApp();
  if (trigger.startsWith('settings-')) await fireEvent.press(view.getByTestId('nav-tab-settings'));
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
