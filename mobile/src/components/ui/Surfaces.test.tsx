/**
 * 浮层容器（M9-FIX3）：面板与弹窗的内容区必须是不透明 `popover` 实底。
 *
 * 安卓没有真模糊，半透明 `glassBg` 会让底下的信件标题透上来；磨砂感只靠顶部釉面高光外缘
 * （`glassBorder`）+ `float` 投影 + 暗色遮罩（`scrim`）表达，`glassBg` 只留给底部导航栏。
 */
import type { ReactElement } from 'react';
import { StyleSheet, Text } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { fireEvent, render } from '@testing-library/react-native';

import { ThemeContext, type ThemeContextValue } from '../../theme/ThemeProvider';
import { dark, light, space } from '../../theme/tokens';
import { DialogSurface, SheetScrim, SheetSurface } from './Surfaces';

jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);

const INSETS = { top: 24, bottom: 24, left: 0, right: 0 };

function themed(scheme: 'light' | 'dark') {
  const value: ThemeContextValue = { mode: scheme, scheme, colors: scheme === 'light' ? light : dark, reduceMotion: false, setMode: () => {} };
  return value;
}

async function renderIn(scheme: 'light' | 'dark', node: ReactElement) {
  return render(
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 360, height: 800 }, insets: INSETS }}>
      <ThemeContext.Provider value={themed(scheme)}>{node}</ThemeContext.Provider>
    </SafeAreaProvider>,
  );
}

function paintOf(node: { props: { style?: unknown } }) {
  return StyleSheet.flatten(node.props.style as never) as Record<string, unknown>;
}

describe('浮层容器：不透明瓷面 + 釉边 + 遮罩', () => {
  it('底部面板用不透明 popover 实底，不是半透明 glassBg', async () => {
    const view = await renderIn('light', <SheetSurface testID="sheet"><Text>内容</Text></SheetSurface>);
    const paint = paintOf(view.getByTestId('sheet'));
    expect(paint.backgroundColor).toBe(light.popover);
    expect(paint.backgroundColor).not.toBe(light.glassBg);
    expect(paint.borderColor).toBe(light.glassBorder);
    expect(String(paint.boxShadow)).toContain('inset');
  });

  it('墨釉下同样是实底 popover，且底部让出系统手势区', async () => {
    const view = await renderIn('dark', <SheetSurface testID="sheet"><Text>内容</Text></SheetSurface>);
    const paint = paintOf(view.getByTestId('sheet'));
    expect(paint.backgroundColor).toBe(dark.popover);
    expect(paint.backgroundColor).not.toBe(dark.glassBg);
    expect(paint.paddingBottom).toBe(INSETS.bottom + space.md);
  });

  it('弹窗内容区也是不透明 popover 实底，并标记为模态', async () => {
    const view = await renderIn('light', <DialogSurface testID="dialog"><Text>确定？</Text></DialogSurface>);
    const node = view.getByTestId('dialog');
    const paint = paintOf(node);
    expect(paint.backgroundColor).toBe(light.popover);
    expect(paint.borderColor).toBe(light.glassBorder);
    expect(node.props.accessibilityViewIsModal).toBe(true);
  });

  it('遮罩：白瓷暖炭 0.32、墨釉纯黑 0.5，点一下收起', async () => {
    const onPress = jest.fn();
    const view = await renderIn('light', <SheetScrim testID="scrim" accessibilityLabel="关闭" onPress={onPress} />);
    expect(paintOf(view.getByTestId('scrim')).backgroundColor).toBe(light.scrim);
    await fireEvent.press(view.getByTestId('scrim'));
    expect(onPress).toHaveBeenCalledTimes(1);

    const darkView = await renderIn('dark', <SheetScrim testID="scrim" accessibilityLabel="关闭" onPress={onPress} />);
    expect(paintOf(darkView.getByTestId('scrim')).backgroundColor).toBe(dark.scrim);
  });
});
