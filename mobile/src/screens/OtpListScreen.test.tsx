jest.mock('lucide-react-native', () => new Proxy({}, { get: () => () => null }));

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react-native';
import * as Clipboard from 'expo-clipboard';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { UnifoldClient, VerificationCode } from '@unifold/shared';

import { SnackbarHost, clearSnackbars } from '../components/SnackbarHost';
import { ThemeProvider } from '../theme/ThemeProvider';
import { mobileI18n, setMobileLocale } from '../i18n/mobileI18n';
import { OtpListScreen } from './OtpListScreen';

const codeItem = {
  message_id: 'message-1', thread_id: 'thread-1', code: '482951', subject: 'Your verification code',
  from_name: 'Account service', from_address: 'notify@example.test', received_at: 1_800_000_000,
} as VerificationCode;

async function renderScreen() {
  const client = {
    listVerificationCodes: jest.fn(async () => ({ codes: [codeItem], total: 1 })),
  } as unknown as UnifoldClient;
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const onOpenThread = jest.fn();
  const view = await render(
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 24, right: 0, bottom: 24, left: 0 } }}>
      <QueryClientProvider client={queryClient}>
        <ThemeProvider>
          <OtpListScreen client={client} onBack={jest.fn()} onOpenThread={onOpenThread} />
          <SnackbarHost />
        </ThemeProvider>
      </QueryClientProvider>
    </SafeAreaProvider>,
  );
  return { ...view, client, onOpenThread };
}

describe('OtpListScreen', () => {
  beforeEach(async () => {
    clearSnackbars();
    setMobileLocale('zh-CN');
    await mobileI18n.changeLanguage('zh-CN');
  });
  afterEach(() => { cleanup(); jest.restoreAllMocks(); });

  it('列表项打开原邮件，复制按钮写入剪贴板并显示已复制提示', async () => {
    const clipboard = jest.spyOn(Clipboard, 'setStringAsync').mockResolvedValue(true);
    const view = await renderScreen();
    await waitFor(() => expect(view.getByTestId('otp-list-row-message-1')).toBeTruthy());
    await fireEvent.press(view.getByTestId('otp-open-message-1'));
    expect(view.onOpenThread).toHaveBeenCalledWith('thread-1');

    await fireEvent.press(view.getByTestId('otp-copy-message-1'));
    await waitFor(() => expect(clipboard).toHaveBeenCalledTimes(1));
    expect(await view.findByText('验证码已复制')).toBeTruthy();
    expect(view.client.listVerificationCodes).toHaveBeenCalledWith({ withinMinutes: 1440, limit: 30 });
  });
});
