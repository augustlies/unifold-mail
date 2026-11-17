/**
 * 离线提示条测试：可见性、读屏播报与恢复联网后的收起。
 */
import type { ReactNode } from 'react';
import { act, render } from '@testing-library/react-native';
import { onlineManager } from '@tanstack/react-query';

import { setMobileLocale } from '../i18n/mobileI18n';
import { ThemeContext, type ThemeContextValue } from '../theme/ThemeProvider';
import { light } from '../theme/tokens';
import { OfflineBanner, OfflineBannerView } from './OfflineBanner';

jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);
jest.mock('lucide-react-native', () => ({ WifiOff: () => null }));

setMobileLocale('zh-CN');

const theme: ThemeContextValue = { mode: 'light', scheme: 'light', colors: light, reduceMotion: false, setMode: () => {} };

function wrap(node: ReactNode) {
  return <ThemeContext.Provider value={theme}>{node}</ThemeContext.Provider>;
}

describe('OfflineBannerView', () => {
  it('离线时展示缓存说明与写操作原因，并让读屏礼貌播报', async () => {
    const { getByTestId, getByText } = await render(wrap(<OfflineBannerView visible />));
    const banner = getByTestId('offline-banner');
    expect(banner.props.accessibilityLiveRegion).toBe('polite');
    expect(getByText('当前处于离线状态，正在显示已缓存内容')).toBeTruthy();
    expect(getByText('归档、发送等操作需要联网，恢复网络后再试。')).toBeTruthy();
  });

  it('在线时不占位', async () => {
    const { queryByTestId } = await render(wrap(<OfflineBannerView visible={false} />));
    expect(queryByTestId('offline-banner')).toBeNull();
  });
});

describe('OfflineBanner', () => {
  it('跟随 onlineManager：断网出现，恢复联网后收起', async () => {
    onlineManager.setOnline(true);
    const { queryByTestId } = await render(wrap(<OfflineBanner />));
    expect(queryByTestId('offline-banner')).toBeNull();

    await act(async () => onlineManager.setOnline(false));
    expect(queryByTestId('offline-banner')).toBeTruthy();

    await act(async () => onlineManager.setOnline(true));
    expect(queryByTestId('offline-banner')).toBeNull();
  });
});
