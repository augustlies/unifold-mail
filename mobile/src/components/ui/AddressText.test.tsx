import { render } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import { AddressText } from './AddressText';

const LONG = 'team-engineering-all-hands@example.test';

describe('AddressText 单行地址', () => {
  it('单行 + 中间省略 + 读屏全址', async () => {
    const view = await render(<AddressText address={LONG} />);
    const node = view.getByText(LONG, { exact: true });

    expect(node.props.numberOfLines).toBe(1);
    expect(node.props.ellipsizeMode).toBe('middle');
    expect(node.props.accessibilityLabel).toBe(LONG);
    // 由父容器约束宽度、自己算省略，而不是溢出后被父级硬裁。
    expect(StyleSheet.flatten(node.props.style)).toMatchObject({ flexShrink: 1 });
  });

  it('绝不带 selectable：安卓可选中时 TextView 不画省略号，长地址会被哑截断', async () => {
    const view = await render(<AddressText address={LONG} testID="address" />);
    const node = view.getByTestId('address');

    expect(node.props.selectable).not.toBe(true);
    expect(node.props.selectable).toBeUndefined();
  });

  it('调用方即使硬塞 selectable 也不会渲染成可选中', async () => {
    // 组件已不接受该属性；这里模拟 JS 侧误传，保证省略号仍然生效。
    const view = await render(<AddressText address={LONG} {...({ selectable: true } as object)} />);
    const node = view.getByText(LONG, { exact: true });

    expect(node.props.selectable).not.toBe(true);
    expect(node.props.ellipsizeMode).toBe('middle');
  });
});
