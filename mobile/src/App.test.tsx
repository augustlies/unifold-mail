import { render } from '@testing-library/react-native';

import { App } from './App';

// SafeAreaProvider 依赖原生模块，测试里用官方 jest mock 提供固定的 insets / frame。
jest.mock('react-native-safe-area-context', () =>
  jest.requireActual('react-native-safe-area-context/jest/mock').default,
);
// 原生 WebView 在 jest 里没有原生模块（读信页要用），换成普通 View。
jest.mock('react-native-webview', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  const RN = jest.requireActual<typeof import('react-native')>('react-native');
  return { WebView: (props: Record<string, unknown>) => React.createElement(RN.View, props) };
});
// lucide 只发 ESM，jest 默认不转 node_modules；图标不参与断言，换成空组件。
jest.mock('lucide-react-native', () => {
  const { View } = jest.requireActual('react-native');
  const Icon = () => <View />;
  return { Eye: Icon, EyeOff: Icon, Inbox: Icon, ClipboardCheck: Icon, LayoutDashboard: Icon, Settings: Icon };
});

describe('App 根组件', () => {
  it('启动校验后落到登录页（未登录时）', async () => {
    const { findByTestId, getAllByText } = await render(<App />);
    // checkSession 读不到会话 → anonymous → 登录页；不再停在启动校验页。
    expect(await findByTestId('login-submit')).toBeTruthy();
    // 品牌名两种语言都含 “Unifold”（中文词典是「归一 Unifold」）。
    expect(getAllByText(/Unifold/).length).toBeGreaterThan(0);
  });
});
