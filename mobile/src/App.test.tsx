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
  return { Mail: Icon, User: Icon, Search: Icon, Pencil: Icon, Plus: Icon, ChevronRight: Icon, ChevronDown: Icon, ChevronUp: Icon, Star: Icon, KeyRound: Icon, FileText: Icon, Send: Icon, Archive: Icon, ShieldAlert: Icon, Trash2: Icon, Folder: Icon, Eye: Icon, EyeOff: Icon, Inbox: Icon, ClipboardCheck: Icon, LayoutDashboard: Icon, Settings: Icon, WifiOff: Icon };
});
// 邮件缓存持久化与网络状态各依赖一个原生模块：用官方 jest mock 换成内存实现。
jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('@react-native-community/netinfo', () =>
  jest.requireActual('@react-native-community/netinfo/jest/netinfo-mock'),
);

// 通知/后台任务依赖原生模块，jest 里换成可断言的假实现（本测试只验登录落地页）。
jest.mock('expo-notifications', () => ({
  AndroidImportance: { DEFAULT: 5, HIGH: 6 },
  setNotificationChannelAsync: jest.fn(async () => null),
  getPermissionsAsync: jest.fn(async () => ({ granted: false, canAskAgain: true })),
  requestPermissionsAsync: jest.fn(async () => ({ granted: false, canAskAgain: true })),
  scheduleNotificationAsync: jest.fn(async () => 'n1'),
  addNotificationResponseReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
  getLastNotificationResponse: jest.fn(() => null),
  clearLastNotificationResponse: jest.fn(),
  dismissAllNotificationsAsync: jest.fn(async () => undefined),
}));
jest.mock('expo-task-manager', () => ({ isTaskDefined: jest.fn(() => true), defineTask: jest.fn() }));
jest.mock('expo-background-fetch', () => ({
  BackgroundFetchStatus: { Available: 3 },
  BackgroundFetchResult: { NoData: 1, NewData: 2, Failed: 3 },
  getStatusAsync: jest.fn(async () => 3),
  registerTaskAsync: jest.fn(async () => undefined),
  unregisterTaskAsync: jest.fn(async () => undefined),
}));

describe('App 根组件', () => {
  it('启动校验后落到登录页（未登录时）', async () => {
    const { findByTestId, getAllByText } = await render(<App />);
    // checkSession 读不到会话 → anonymous → 登录页；不再停在启动校验页。
    expect(await findByTestId('login-submit')).toBeTruthy();
    // Jest 默认英文环境，品牌名按界面语言显示英文产品名。
    expect(getAllByText(/Unifold/).length).toBeGreaterThan(0);
  });
});
