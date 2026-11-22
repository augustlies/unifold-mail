import { render, waitFor } from '@testing-library/react-native';
import { AccessibilityInfo, Animated, Dimensions, Text } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

jest.mock('lucide-react-native', () => ({
  Mail: () => null,
  User: () => null,
  ClipboardCheck: () => null,
  Inbox: () => null,
  LayoutDashboard: () => null,
  Settings: () => null,
}));

import { AdaptiveScaffold } from '../navigation/AdaptiveScaffold';
import { ThemeProvider } from '../theme/ThemeProvider';
import type { ThemeSkin } from '../theme/tokens';
import { KiroweenDecor } from './KiroweenDecor';

const INITIAL_METRICS = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 24, left: 0, right: 0, bottom: 24 },
};

async function renderWithTheme(
  ui: React.ReactElement,
  { skin = 'porcelain', mode = 'light' }: { skin?: ThemeSkin; mode?: 'light' | 'dark' } = {},
) {
  return render(
    <SafeAreaProvider initialMetrics={INITIAL_METRICS}>
      <ThemeProvider initialMode={mode} initialSkin={skin}>
        {ui}
      </ThemeProvider>
    </SafeAreaProvider>,
  );
}

describe('KiroweenDecor', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('renders nothing when skin is porcelain', async () => {
    const { queryByTestId } = await renderWithTheme(<KiroweenDecor variant="login" />, { skin: 'porcelain' });
    expect(queryByTestId('kiroween-decor', { includeHiddenElements: true })).toBeNull();
  });

  it('renders non-accessible, pointer-none decor in kiroween light and dark schemes', async () => {
    for (const mode of ['light', 'dark'] as const) {
      const { getByTestId, queryByTestId } = await renderWithTheme(<KiroweenDecor variant="login" />, { skin: 'kiroween', mode });
      // 默认查询（无障碍树）不可见
      expect(queryByTestId('kiroween-decor')).toBeNull();
      // 含隐藏元素查询可见且属性正确
      const decor = getByTestId('kiroween-decor', { includeHiddenElements: true });
      expect(decor.props.accessible).toBe(false);
      expect(decor.props.importantForAccessibility).toBe('no-hide-descendants');
      expect(decor.props.pointerEvents).toBe('none');
    }
  });

  it('stops animation loop when reduceMotion is enabled', async () => {
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
    const stopMock = jest.fn();
    jest.spyOn(Animated, 'loop').mockReturnValue({
      start: jest.fn(),
      stop: stopMock,
      reset: jest.fn(),
    } as unknown as Animated.CompositeAnimation);

    await renderWithTheme(<KiroweenDecor variant="login" />, { skin: 'kiroween' });
    await waitFor(() => expect(stopMock).toHaveBeenCalled());
  });

  it('adapts to short screen (360x640) and landscape (800x360) without errors', async () => {
    jest.spyOn(Dimensions, 'get').mockReturnValue({ width: 360, height: 640, scale: 2, fontScale: 1.3 });
    const shortRes = await renderWithTheme(<KiroweenDecor variant="login" />, { skin: 'kiroween' });
    expect(shortRes.getByTestId('kiroween-decor', { includeHiddenElements: true })).toBeTruthy();

    jest.spyOn(Dimensions, 'get').mockReturnValue({ width: 800, height: 360, scale: 2, fontScale: 1.3 });
    const landRes = await renderWithTheme(<KiroweenDecor variant="scaffold" />, { skin: 'kiroween', mode: 'dark' });
    expect(landRes.getByTestId('kiroween-decor', { includeHiddenElements: true })).toBeTruthy();
  });

  it('mounts decor inside AdaptiveScaffold only when skin is kiroween', async () => {
    const porcelainRes = await renderWithTheme(
      <AdaptiveScaffold activeTab="inbox" onSelectTab={jest.fn()} pendingCount={0} client={null}>
        <Text>Inbox</Text>
      </AdaptiveScaffold>,
      { skin: 'porcelain' },
    );
    expect(porcelainRes.queryByTestId('kiroween-decor', { includeHiddenElements: true })).toBeNull();

    const kiroweenRes = await renderWithTheme(
      <AdaptiveScaffold activeTab="inbox" onSelectTab={jest.fn()} pendingCount={0} client={null}>
        <Text>Inbox</Text>
      </AdaptiveScaffold>,
      { skin: 'kiroween' },
    );
    expect(kiroweenRes.getByTestId('kiroween-decor', { includeHiddenElements: true })).toBeTruthy();
  });
});
