/**
 * 自适应导航外壳测试：底栏 / 侧轨断点、选中态读数、待审批角标与系统返回键。
 * 宽度用 `useWindowDimensions` 的模块 mock 切换（390dp 手机竖屏 / 800dp 平板横屏），
 * 不连后端：待审批数量要么写死，要么注入只回内存的假客户端。
 */
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { BackHandler, Text } from 'react-native';

import type { UnifoldClient } from '@unifold/shared';

import { t, setMobileLocale } from '../i18n/mobileI18n';
import {
  AdaptiveScaffold,
  formatPendingBadge,
  PENDING_POLL_MS,
  usePendingApprovalCount,
} from './AdaptiveScaffold';
import type { MainTabId } from './types';

jest.mock('react-native-safe-area-context', () =>
  jest.requireActual('react-native-safe-area-context/jest/mock').default,
);
// 该包只发 ESM，jest 默认不转 node_modules；图标不参与断言，换成空组件。
jest.mock('lucide-react-native', () => {
  const { View } = jest.requireActual('react-native');
  const Icon = () => <View />;
  return { Mail: Icon, User: Icon, Inbox: Icon, ClipboardCheck: Icon, LayoutDashboard: Icon, Settings: Icon };
});
// `react-native` 的 useWindowDimensions 直接转出这个模块，mock 它即可模拟 390 / 800dp。
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: jest.fn(),
}));

const useWindowDimensions = jest.requireMock('react-native/Libraries/Utilities/useWindowDimensions').default as jest.Mock;

// jest 环境的系统语言是 en-US；断言按中文词典走。
setMobileLocale('zh-CN');

// 轮询用例会开假定时器；任何用例失败都不许把假定时器漏给下一个用例。
afterEach(() => {
  jest.useRealTimers();
  setMobileLocale('zh-CN');
});

const mockWidth = (width: number) => {
  useWindowDimensions.mockReturnValue({ width, height: 800, scale: 2, fontScale: 1 });
};

const fakeClient = (listApprovals: jest.Mock) => ({ listApprovals }) as unknown as UnifoldClient;

async function renderScaffold(options: { activeTab?: MainTabId; pendingCount?: number } = {}) {
  const onSelectTab = jest.fn();
  const view = await render(
    <AdaptiveScaffold activeTab={options.activeTab ?? 'inbox'} onSelectTab={onSelectTab} pendingCount={options.pendingCount}>
      <Text>内容区</Text>
    </AdaptiveScaffold>,
  );
  return { onSelectTab, ...view };
}

describe('AdaptiveScaffold 断点', () => {
  it('390dp 手机竖屏：底部 3 项导航栏，无侧轨', async () => {
    mockWidth(390);
    const { getByTestId, queryByTestId, getAllByRole, getByRole } = await renderScaffold();
    expect(getByTestId('nav-bar')).toBeTruthy();
    expect(queryByTestId('nav-rail')).toBeNull();
    expect(getAllByRole('tab')).toHaveLength(3);
    expect(getByRole('tab', { name: t('mobile.nav.mail') }).props.accessibilityState).toEqual({ selected: true });
    expect(getByRole('tab', { name: new RegExp(`^${t('nav.approvals')}`) }).props.accessibilityState).toEqual({ selected: false });
    expect(getByRole('tab', { name: new RegExp(`^${t('nav.approvals')}`) }).props.accessibilityRole).toBe('tab');
  });

  it('800dp 横屏：左侧导航轨，无底栏', async () => {
    mockWidth(800);
    const { getByRole, getByTestId, queryByTestId } = await renderScaffold({ activeTab: 'settings' });
    expect(getByTestId('nav-rail')).toBeTruthy();
    expect(queryByTestId('nav-bar')).toBeNull();
    expect(getByRole('tab', { name: t('mobile.nav.me') }).props.accessibilityState).toEqual({ selected: true });
  });

  it('点目的地就切换', async () => {
    mockWidth(390);
    const { getByRole, onSelectTab } = await renderScaffold();
    await fireEvent.press(getByRole('tab', { name: t('mobile.nav.me') }));
    expect(onSelectTab).toHaveBeenCalledWith('settings');
  });
});

describe('待审批角标', () => {
  it('0 不显示，3 显示 3，超过 99 显示 99+', async () => {
    mockWidth(390);
    const zero = await renderScaffold({ pendingCount: 0 });
    expect(zero.queryByTestId('nav-badge-approvals')).toBeNull();
    await zero.unmount();

    const three = await renderScaffold({ pendingCount: 3 });
    expect(three.getByText('3', { includeHiddenElements: true })).toBeTruthy();
    expect(three.getByRole('tab', { name: new RegExp(`^${t('nav.approvals')}`) }).props.accessibilityLabel).toContain('3 条待审批');
    await three.unmount();

    const many = await renderScaffold({ pendingCount: 120 });
    expect(many.getByText('99+', { includeHiddenElements: true })).toBeTruthy();
  });

  it('formatPendingBadge 边界', () => {
    expect(formatPendingBadge(0)).toBeNull();
    expect(formatPendingBadge(-1)).toBeNull();
    expect(formatPendingBadge(Number.NaN)).toBeNull();
    expect(formatPendingBadge(1)).toBe('1');
    expect(formatPendingBadge(99)).toBe('99');
    expect(formatPendingBadge(100)).toBe('99+');
  });

  it('轮询：挂载拉一次、30 秒再拉一次，失败保留上次计数', async () => {
    // 微任务与 setImmediate 留给 React 的 act 冲刷，只假掉 setTimeout/setInterval。
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'queueMicrotask', 'nextTick', 'requestAnimationFrame'] });
    const listApprovals = jest
      .fn()
      .mockResolvedValueOnce({ approvals: [{}, {}, {}] })
      .mockRejectedValueOnce(new Error('offline'));
    const client = fakeClient(listApprovals);
    function Probe() {
      const count = usePendingApprovalCount(client);
      return <Text testID="count">{String(count)}</Text>;
    }
    const { getByTestId } = await render(<Probe />);
    await act(async () => {});
    expect(getByTestId('count').props.children).toBe('3');
    expect(listApprovals).toHaveBeenCalledWith({ status: 'pending', limit: 100 });

    await act(async () => {
      jest.advanceTimersByTime(PENDING_POLL_MS);
    });
    expect(listApprovals).toHaveBeenCalledTimes(2);
    expect(getByTestId('count').props.children).toBe('3');
  });

  it('没有客户端时计数为 0、不报错', async () => {
    function Probe() {
      const count = usePendingApprovalCount(null);
      return <Text testID="count">{String(count)}</Text>;
    }
    const { getByTestId } = await render(<Probe />);
    await waitFor(() => expect(getByTestId('count').props.children).toBe('0'));
  });
});

describe('系统返回键', () => {
  const handlers: Array<() => boolean> = [];

  beforeEach(() => {
    handlers.length = 0;
    jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, handler) => {
      handlers.push(handler as () => boolean);
      return { remove: jest.fn() } as unknown as ReturnType<typeof BackHandler.addEventListener>;
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('非收件箱主目的地先回收件箱', async () => {
    mockWidth(390);
    const { onSelectTab } = await renderScaffold({ activeTab: 'approvals' });
    expect(handlers).toHaveLength(1);
    expect(handlers[0]?.()).toBe(true);
    expect(onSelectTab).toHaveBeenCalledWith('inbox');
  });

  it('收件箱根页放行给系统（退出 / 预测性返回）', async () => {
    mockWidth(390);
    const { onSelectTab } = await renderScaffold({ activeTab: 'inbox' });
    expect(handlers[0]?.()).toBe(false);
    expect(onSelectTab).not.toHaveBeenCalled();
  });
});

it('三栏文案随语言切换实时更新', async () => {
  mockWidth(390);
  const view = await renderScaffold();
  expect(view.getByText('邮件', { includeHiddenElements: true })).toBeTruthy(); expect(view.getByText('我的', { includeHiddenElements: true })).toBeTruthy();
  await act(async () => { setMobileLocale('en-US'); });
  expect(view.getByText('Mail', { includeHiddenElements: true })).toBeTruthy(); expect(view.getByText('Me', { includeHiddenElements: true })).toBeTruthy();
});
