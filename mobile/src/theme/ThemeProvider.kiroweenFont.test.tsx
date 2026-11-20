jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: jest.fn(),
    setItem: jest.fn(),
  },
}));
jest.mock('expo-font', () => ({ __esModule: true, loadAsync: jest.fn() }));

import AsyncStorage from '@react-native-async-storage/async-storage';
import { loadAsync } from 'expo-font';
import { act, render, waitFor } from '@testing-library/react-native';
import { Text, type TextStyle } from 'react-native';

import { SKIN_STORAGE_KEY, ThemeProvider, useHeadingStyle, useTheme } from './ThemeProvider';
import { kiroweenLight, palettes } from './tokens';
import { KIROWEEN_FONT_FAMILY, typeScale } from './typography';

const mockLoadAsync = loadAsync as jest.MockedFunction<typeof loadAsync>;
const mockGetItem = AsyncStorage.getItem as jest.Mock;
const mockSetItem = AsyncStorage.setItem as jest.Mock;

const heading: TextStyle = typeScale.headlineSmall;

let theme: ReturnType<typeof useTheme> | null = null;
let headingStyle: ((style: TextStyle, text: string | null | undefined) => TextStyle) | null = null;

function Probe() {
  theme = useTheme();
  headingStyle = useHeadingStyle();
  return <Text>{theme.skin}</Text>;
}

/** 手动控制何时「加载完字族」，用来看清切换前后两个瞬间。 */
function deferred() {
  let resolve: () => void = () => {};
  const promise = new Promise<void>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function renderProvider(initialSkin?: 'porcelain' | 'kiroween') {
  return render(
    <ThemeProvider initialMode="light" initialSkin={initialSkin}>
      <Probe />
    </ThemeProvider>,
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  theme = null;
  headingStyle = null;
});

describe('ThemeProvider × Kiroween font', () => {
  it('preloads the family before hydrating a persisted Kiroween skin (no font flash)', async () => {
    const font = deferred();
    mockGetItem.mockResolvedValueOnce('kiroween');
    mockLoadAsync.mockReturnValueOnce(font.promise);

    renderProvider();
    await waitFor(() => expect(mockLoadAsync).toHaveBeenCalledTimes(1));

    // 字族还没加载完：皮肤仍是白瓷，标题照旧用系统字体，先亮屏不留白。
    expect(theme!.skin).toBe('porcelain');
    expect(theme!.colors).toBe(palettes.light);
    expect(headingStyle!(heading, 'Inbox')).toBe(heading);

    await act(async () => {
      font.resolve();
    });

    await waitFor(() => expect(theme!.skin).toBe('kiroween'));
    expect(theme!.colors).toBe(kiroweenLight);
    expect(theme!.kiroweenFontLoaded).toBe(true);
    expect(headingStyle!(heading, 'Inbox').fontFamily).toBe(KIROWEEN_FONT_FAMILY);
    expect(headingStyle!(heading, '收件箱')).toBe(heading);
  });

  it('never loads the font while the porcelain skin is active', async () => {
    mockGetItem.mockResolvedValueOnce('porcelain');
    renderProvider();
    await waitFor(() => expect(mockGetItem).toHaveBeenCalledWith(SKIN_STORAGE_KEY));
    await waitFor(() => expect(theme).not.toBeNull());

    expect(mockLoadAsync).not.toHaveBeenCalled();
    expect(theme!.skin).toBe('porcelain');
    expect(theme!.kiroweenFontLoaded).toBeFalsy();
    expect(headingStyle!(heading, 'Inbox')).toBe(heading);
  });

  it('keeps the Kiroween palette but falls back to system fonts when loading fails', async () => {
    mockGetItem.mockResolvedValueOnce('kiroween');
    mockLoadAsync.mockRejectedValueOnce(new Error('font missing'));

    renderProvider();
    await waitFor(() => expect(theme!.skin).toBe('kiroween'));

    expect(mockLoadAsync).toHaveBeenCalledTimes(1);
    expect(theme!.colors).toBe(kiroweenLight);
    expect(theme!.kiroweenFontLoaded).toBe(false);
    expect(headingStyle!(heading, 'Inbox')).toBe(heading);
  });

  it('loads the family before switching skins from settings', async () => {
    mockSetItem.mockResolvedValue(undefined);
    const font = deferred();
    mockLoadAsync.mockReturnValueOnce(font.promise);

    renderProvider('porcelain');
    await waitFor(() => expect(theme).not.toBeNull());
    expect(mockLoadAsync).not.toHaveBeenCalled();

    await act(async () => {
      theme!.setSkin?.('kiroween');
    });
    await waitFor(() => expect(mockLoadAsync).toHaveBeenCalledTimes(1));
    expect(theme!.skin).toBe('porcelain');

    await act(async () => {
      font.resolve();
    });
    await waitFor(() => expect(theme!.skin).toBe('kiroween'));
    expect(mockSetItem).toHaveBeenCalledWith(SKIN_STORAGE_KEY, 'kiroween');
    expect(headingStyle!(heading, 'Kiroween').fontFamily).toBe(KIROWEEN_FONT_FAMILY);
  });

  it('loads the family once when Kiroween comes straight from the initial skin', async () => {
    mockLoadAsync.mockResolvedValue(undefined);
    renderProvider('kiroween');

    await waitFor(() => expect(theme!.kiroweenFontLoaded).toBe(true));
    expect(mockLoadAsync).toHaveBeenCalledTimes(1);
    expect(mockGetItem).not.toHaveBeenCalled();
    expect(theme!.colors).toBe(kiroweenLight);
    expect(headingStyle!(heading, 'Inbox').fontFamily).toBe(KIROWEEN_FONT_FAMILY);
  });
});

it('restores a manually picked theme mode after remount', async () => {
  const persisted = new Map<string, string>();
  mockSetItem.mockImplementation(async (key: string, value: string) => { persisted.set(key, value); });
  mockGetItem.mockImplementation(async (key: string) => persisted.get(key) ?? null);
  const first = await render(<ThemeProvider initialSkin="porcelain"><Probe /></ThemeProvider>);
  await act(async () => { theme!.setMode('dark'); });
  expect(theme!.scheme).toBe('dark');
  first.unmount();
  await render(<ThemeProvider initialSkin="porcelain"><Probe /></ThemeProvider>);
  await waitFor(() => expect(theme!.mode).toBe('dark'));
});
