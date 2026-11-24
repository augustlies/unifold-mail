jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: jest.fn(),
    setItem: jest.fn(),
  },
}));

import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, render, waitFor } from '@testing-library/react-native';
import { Text } from 'react-native';

import { SKIN_STORAGE_KEY, ThemeContext, ThemeProvider, useTheme } from './ThemeProvider';
import {
  kiroweenDark,
  kiroweenDecor,
  kiroweenLight,
  palettes,
  resolvePalette,
  THEME_SKINS,
  type ThemeColors,
} from './tokens';

import { contrast } from './contrast.test-support';
import { resolveM3Palette } from './m3Tokens';

function assertKiroweenContrast(palette: ThemeColors, label: string) {
  for (const bg of [palette.background, palette.surface, palette.raised, palette.reading, palette.selected]) {
    expect(contrast(palette.text, bg)).toBeGreaterThanOrEqual(4.5);
  }
  for (const bg of [palette.background, palette.surface, palette.raised]) {
    expect(contrast(palette.textMuted, bg)).toBeGreaterThanOrEqual(4.5);
  }
  expect(contrast(palette.onPrimary, palette.primary)).toBeGreaterThanOrEqual(4.5);
  expect(contrast(palette.onAccent, palette.accent)).toBeGreaterThanOrEqual(4.5);
  expect(contrast(palette.inputBorder, palette.background)).toBeGreaterThanOrEqual(3.0);
  expect(label.length).toBeGreaterThan(0);
}

describe('Kiroween tokens & ThemeProvider', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('exports porcelain & kiroween skins and keeps porcelain palettes intact', () => {
    expect(THEME_SKINS).toEqual(['porcelain', 'kiroween']);
    expect(resolvePalette('porcelain', 'light')).toBe(palettes.light);
    expect(resolvePalette('porcelain', 'dark')).toBe(palettes.dark);
    expect(resolvePalette('kiroween', 'light')).toBe(kiroweenLight);
    expect(resolvePalette('kiroween', 'dark')).toBe(kiroweenDark);
    expect(kiroweenDecor.light.pumpkin).toMatch(/^#[0-9A-F]{6}$/);
    expect(kiroweenDecor.dark.moon).toMatch(/^#[0-9A-F]{6}$/);
  });

  it('meets WCAG 2.1 contrast for Kiroween light and dark palettes', () => {
    assertKiroweenContrast(kiroweenLight, 'kiroweenLight');
    assertKiroweenContrast(kiroweenDark, 'kiroweenDark');
  });

  it('supplies M3 roles without a provider and for legacy fixed contexts', async () => {
    let latest: ReturnType<typeof useTheme> | undefined;
    function Probe() {
      latest = useTheme();
      return null;
    }
    const view = await render(<Probe />);
    expect(latest!.m3Colors).toBe(resolveM3Palette('porcelain', 'light'));
    const legacy = {
      mode: 'dark' as const, scheme: 'dark' as const, colors: palettes.dark,
      reduceMotion: true, setMode: jest.fn(),
    };
    await view.rerender(<ThemeContext.Provider value={legacy}><Probe /></ThemeContext.Provider>);
    expect(latest!.m3Colors).toBe(resolveM3Palette('porcelain', 'dark'));
    expect(latest!.colors).toBe(legacy.colors);
    expect(latest!.setMode).toBe(legacy.setMode);
    expect(latest!.reduceMotion).toBe(true);
    expect(legacy).not.toHaveProperty('m3Colors');
  });

  it('updates both token tracks when switching modes manually', async () => {
    (AsyncStorage.setItem as jest.Mock).mockResolvedValue(undefined);
    let latest: ReturnType<typeof useTheme> | undefined;
    function Probe() {
      latest = useTheme();
      return null;
    }
    await render(<ThemeProvider initialMode="light" initialSkin="porcelain"><Probe /></ThemeProvider>);
    expect(latest!.m3Colors).toBe(resolveM3Palette('porcelain', 'light'));
    expect(latest!.colors).toBe(palettes.light);
    await act(async () => { latest!.setMode('dark'); });
    expect(latest!.m3Colors).toBe(resolveM3Palette('porcelain', 'dark'));
    expect(latest!.colors).toBe(palettes.dark);
    await act(async () => { latest!.setMode('cream'); });
    expect(latest!.m3Colors).toBe(resolveM3Palette('porcelain', 'light'));
    expect(latest!.colors).toBe(palettes.light);
  });

  it('defaults to porcelain and hydrates persisted kiroween skin', async () => {
    (AsyncStorage.getItem as jest.Mock).mockResolvedValueOnce('kiroween');
    let latest: ReturnType<typeof useTheme> | null = null;
    function Probe() {
      latest = useTheme();
      return <Text>{`${latest.skin}:${latest.scheme}`}</Text>;
    }

    render(
      <ThemeProvider initialMode="dark">
        <Probe />
      </ThemeProvider>,
    );

    await waitFor(() => {
      expect(latest?.skin).toBe('kiroween');
    });
    expect(latest!.scheme).toBe('dark');
    expect(latest!.colors).toBe(kiroweenDark);
    expect(latest!.m3Colors).toBe(resolveM3Palette('kiroween', 'dark'));
  });

  it('keeps skin orthogonal to mode and persists changes even if storage fails', async () => {
    (AsyncStorage.getItem as jest.Mock).mockRejectedValueOnce(new Error('storage down'));
    (AsyncStorage.setItem as jest.Mock).mockRejectedValueOnce(new Error('storage down'));
    let latest: ReturnType<typeof useTheme> | null = null;
    function Probe() {
      latest = useTheme();
      return <Text>{`${latest.skin}:${latest.mode}`}</Text>;
    }

    render(
      <ThemeProvider initialMode="light">
        <Probe />
      </ThemeProvider>,
    );

    await waitFor(() => expect(latest).not.toBeNull());
    expect(latest!.skin).toBe('porcelain');
    await act(async () => {
      latest!.setSkin?.('kiroween');
    });
    await waitFor(() => expect(latest!.skin).toBe('kiroween'));
    expect(latest!.mode).toBe('light');
    expect(latest!.colors).toBe(kiroweenLight);
    expect(AsyncStorage.setItem).toHaveBeenCalledWith(SKIN_STORAGE_KEY, 'kiroween');

    await act(async () => {
      latest!.setMode('dark');
    });
    await waitFor(() => expect(latest!.scheme).toBe('dark'));
    expect(latest!.skin).toBe('kiroween');
    expect(latest!.colors).toBe(kiroweenDark);
    expect(latest!.m3Colors).toBe(resolveM3Palette('kiroween', 'dark'));
  });
});
