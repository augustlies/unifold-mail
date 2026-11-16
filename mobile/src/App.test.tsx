import { render } from '@testing-library/react-native';

import { App } from './App';

// SafeAreaProvider 依赖原生模块，测试里用官方 jest mock 提供固定的 insets / frame。
jest.mock('react-native-safe-area-context', () =>
  jest.requireActual('react-native-safe-area-context/jest/mock').default,
);

describe('App 根组件', () => {
  it('渲染占位首页且不报错', async () => {
    const { getByText } = await render(<App />);
    expect(getByText('归一')).toBeTruthy();
    expect(getByText('安卓客户端骨架已就位')).toBeTruthy();
  });
});
