import { fireEvent, render, waitFor } from '@testing-library/react-native';
import * as Linking from 'expo-linking';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { UnifoldClient } from '@unifold/shared';

import { ThemeProvider } from '../theme/ThemeProvider';
import { showSnackbar } from './SnackbarHost';
import { TotpManageSheet } from './TotpManageSheet';

jest.mock('lucide-react-native', () => ({
  X: () => null,
}));

jest.mock('expo-linking', () => ({
  openURL: jest.fn(() => Promise.resolve()),
}));

jest.mock('expo-clipboard', () => ({
  setStringAsync: jest.fn(() => Promise.resolve()),
}));

jest.mock('./SnackbarHost', () => ({
  showSnackbar: jest.fn(),
}));

const INITIAL_METRICS = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};

function makeClient(otpauthUri: string): UnifoldClient {
  return {
    setupTOTP: jest.fn().mockResolvedValue({
      setup_ticket: 'ticket-1',
      secret: 'JBSWY3DPEHPK3PXP',
      otpauth_uri: otpauthUri,
    }),
  } as unknown as UnifoldClient;
}

describe('TotpManageSheet otpauth_uri scheme allowlist', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('opens Linking when otpauth_uri uses otpauth scheme', async () => {
    const uri = 'otpauth://totp/Unifold:user@example.com?secret=JBSWY3DPEHPK3PXP&issuer=Unifold';
    const client = makeClient(uri);
    const { getByTestId } = await render(
      <SafeAreaProvider initialMetrics={INITIAL_METRICS}>
        <ThemeProvider>
          <TotpManageSheet visible client={client} onClose={jest.fn()} />
        </ThemeProvider>
      </SafeAreaProvider>,
    );

    const openBtn = await waitFor(() => getByTestId('totp-open-app'));
    fireEvent.press(openBtn);

    expect(Linking.openURL).toHaveBeenCalledTimes(1);
    expect(Linking.openURL).toHaveBeenCalledWith(uri);
    expect(showSnackbar).not.toHaveBeenCalled();
  });

  it.each([
    ['https', 'https://evil.example/totp?secret=SECRET'],
    ['intent', 'intent://scan/#Intent;scheme=zxing;package=com.example;end'],
    ['malformed', 'not a valid uri'],
    ['empty', ''],
  ])('blocks %s URI without calling Linking or leaking URI', async (_label, badUri) => {
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});

    const client = makeClient(badUri);
    const { getByTestId } = await render(
      <SafeAreaProvider initialMetrics={INITIAL_METRICS}>
        <ThemeProvider>
          <TotpManageSheet visible client={client} onClose={jest.fn()} />
        </ThemeProvider>
      </SafeAreaProvider>,
    );

    const openBtn = await waitFor(() => getByTestId('totp-open-app'));
    fireEvent.press(openBtn);

    expect(Linking.openURL).not.toHaveBeenCalled();
    expect(showSnackbar).toHaveBeenCalledTimes(1);
    const snackMsg = (showSnackbar as jest.Mock).mock.calls[0][0]?.message as string;
    if (badUri) {
      expect(snackMsg).not.toContain(badUri);
    }

    const allLogs = [
      ...warnSpy.mock.calls.flat(),
      ...errorSpy.mock.calls.flat(),
      ...logSpy.mock.calls.flat(),
    ].join(' ');
    if (badUri) {
      expect(allLogs).not.toContain(badUri);
    }
    expect(allLogs).not.toContain('JBSWY3DPEHPK3PXP');

    warnSpy.mockRestore();
    errorSpy.mockRestore();
    logSpy.mockRestore();
  });
});
