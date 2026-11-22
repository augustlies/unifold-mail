jest.mock('lucide-react-native', () => new Proxy({}, { get: () => () => null }));
jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'));
jest.mock('../components/SafeEmailWebView', () => ({ SafeEmailWebView: () => null }));

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, waitFor } from '@testing-library/react-native';
import { AccessibilityInfo, Animated, Dimensions, Text } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { UnifoldClient } from '@unifold/shared';

import { MailboxHomeScreen } from '../screens/MailboxHomeScreen';
import { ThemeProvider } from '../theme/ThemeProvider';
import type { ThemeSkin } from '../theme/tokens';
import {
  KiroweenEmptyArt, KiroweenFolderIcon, KiroweenHomeBanner, KiroweenLoadingArt, KiroweenThreadAccent, KiroweenUnreadMark,
} from './KiroweenArt';

const METRICS = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 24, left: 0, right: 0, bottom: 24 },
};
const NO_INSETS = { frame: METRICS.frame, insets: { top: 0, left: 0, right: 0, bottom: 0 } };

function renderThemed(ui: React.ReactElement, { skin = 'porcelain' as ThemeSkin, mode = 'light' as 'light' | 'dark', metrics = METRICS } = {}) {
  return render(
    <SafeAreaProvider initialMetrics={metrics}>
      <ThemeProvider initialMode={mode} initialSkin={skin}>
        {ui}
      </ThemeProvider>
    </SafeAreaProvider>,
  );
}

describe('KiroweenArt 小部件', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('白瓷下零装饰节点，只留调用方自己的内容', async () => {
    const screen = await renderThemed(
      <>
        <KiroweenHomeBanner />
        <KiroweenUnreadMark count={3} testID="unread" />
        <KiroweenFolderIcon role="trash" testID="folder-trash" />
        <KiroweenEmptyArt fallback={<Text>fallback-icon</Text>} />
        <KiroweenLoadingArt />
        <KiroweenThreadAccent />
      </>,
    );
    for (const id of ['kiroween-home-banner', 'kiroween-thread-accent', 'kiroween-loading', 'folder-trash', 'unread-pumpkin']) {
      expect(screen.queryByTestId(id, { includeHiddenElements: true })).toBeNull();
    }
    expect(screen.getByTestId('unread')).toHaveTextContent('3');
    expect(screen.getByText('fallback-icon')).toBeTruthy();
    expect(screen.getByTestId('kiroween-loading-spinner')).toBeTruthy();
  });

  it('Kiroween 下横幅/未读南瓜/文件夹图形/空状态/加载/顶栏点缀全都出节点，且不进无障碍树、不拦触摸', async () => {
    for (const mode of ['light', 'dark'] as const) {
      const screen = await renderThemed(
        <>
          <KiroweenHomeBanner />
          <KiroweenUnreadMark count={3} testID="unread" />
          <KiroweenFolderIcon role="trash" testID="folder-trash" />
          <KiroweenFolderIcon role="drafts" testID="folder-drafts" />
          <KiroweenFolderIcon role="junk" testID="folder-junk" />
          <KiroweenFolderIcon role="sent" testID="folder-sent" />
          <KiroweenFolderIcon role="starred" testID="folder-starred" />
          <KiroweenFolderIcon role="inbox" testID="folder-inbox" />
          <KiroweenEmptyArt kind="ghost" fallback={<Text>fallback-icon</Text>} />
          <KiroweenLoadingArt />
          <KiroweenThreadAccent />
        </>,
        { skin: 'kiroween', mode },
      );
      const banner = screen.getByTestId('kiroween-home-banner', { includeHiddenElements: true });
      expect(banner.props.accessible).toBe(false);
      expect(banner.props.importantForAccessibility).toBe('no-hide-descendants');
      expect(banner.props.pointerEvents).toBe('none');

      expect(screen.getByTestId('unread-pumpkin', { includeHiddenElements: true }).props.accessible).toBe(false);
      expect(screen.getByTestId('unread')).toHaveTextContent('3');

      for (const id of ['folder-trash', 'folder-drafts', 'folder-junk', 'folder-sent', 'folder-starred']) {
        expect(screen.getByTestId(id, { includeHiddenElements: true }).props.importantForAccessibility).toBe('no-hide-descendants');
      }
      // 收件箱没有对应的原创图形，仍是 lucide 线性图标（不套装饰容器）
      expect(screen.queryByTestId('folder-inbox', { includeHiddenElements: true })).toBeNull();

      expect(screen.getByTestId('kiroween-loading', { includeHiddenElements: true }).props.pointerEvents).toBe('none');
      expect(screen.getByTestId('kiroween-thread-accent', { includeHiddenElements: true }).props.pointerEvents).toBe('none');
      expect(screen.queryByText('fallback-icon')).toBeNull();
      expect(screen.queryByTestId('kiroween-loading-spinner')).toBeNull();
    }
  });

  it('状态栏过矮（横屏/无 inset）时不画读信顶栏点缀，也不留空节点', async () => {
    const screen = await renderThemed(<KiroweenThreadAccent />, { skin: 'kiroween', metrics: NO_INSETS });
    expect(screen.queryByTestId('kiroween-thread-accent', { includeHiddenElements: true })).toBeNull();
  });

  it('减少动画时不启动漂浮循环', async () => {
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
    const stopMock = jest.fn();
    jest.spyOn(Animated, 'loop').mockReturnValue({ start: jest.fn(), stop: stopMock, reset: jest.fn() } as unknown as Animated.CompositeAnimation);
    await renderThemed(<KiroweenHomeBanner />, { skin: 'kiroween' });
    await waitFor(() => expect(stopMock).toHaveBeenCalled());
  });

  it('矮屏（360x640）与横屏（800x360）下横幅仍在', async () => {
    jest.spyOn(Dimensions, 'get').mockReturnValue({ width: 360, height: 640, scale: 2, fontScale: 1.3 });
    const short = await renderThemed(<KiroweenHomeBanner />, { skin: 'kiroween' });
    expect(short.getByTestId('kiroween-home-banner', { includeHiddenElements: true })).toBeTruthy();
    jest.spyOn(Dimensions, 'get').mockReturnValue({ width: 800, height: 360, scale: 2, fontScale: 1.3 });
    const land = await renderThemed(<KiroweenHomeBanner />, { skin: 'kiroween', mode: 'dark' });
    expect(land.getByTestId('kiroween-home-banner', { includeHiddenElements: true })).toBeTruthy();
  });

  it('目录首页保留夜空横幅，白瓷下不出装饰节点', async () => {
    const client = {
      listAccounts: jest.fn(async () => ({
        accounts: [{ id: 'acc-1', email_address: 'alice@example.com', display_name: '工作邮箱', provider_code: 'imap', color: '#1B3B8B' }],
        total: 1,
      })),
      listFolders: jest.fn(async () => ({
        folders: [{ id: 'f-trash', account_id: 'acc-1', remote_name: 'Trash', display_name: '废纸篓', role: 'trash', unread_count: 4, total_count: 9, sync_enabled: true }],
      })),
      listDrafts: jest.fn(async () => ({ drafts: [] })),
      listMessages: jest.fn(async () => ({ messages: [], next_cursor: '', total: 0 })),
    } as unknown as UnifoldClient;
    const renderHome = (skin: ThemeSkin) => render(
      <SafeAreaProvider initialMetrics={METRICS}>
        <ThemeProvider initialMode="light" initialSkin={skin}>
          <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}>
            <MailboxHomeScreen client={client} />
          </QueryClientProvider>
        </ThemeProvider>
      </SafeAreaProvider>,
    );

    const porcelain = await renderHome('porcelain');
    expect(await porcelain.findByTestId('home-search-bar')).toBeTruthy();
    expect(porcelain.queryByTestId('kiroween-home-banner', { includeHiddenElements: true })).toBeNull();

    const kiroween = await renderHome('kiroween');
    expect(await kiroween.findByTestId('home-search-bar')).toBeTruthy();
    expect(kiroween.getByTestId('kiroween-home-banner', { includeHiddenElements: true })).toBeTruthy();
  });
});
