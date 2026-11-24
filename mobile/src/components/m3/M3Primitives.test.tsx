import { render, fireEvent } from '@testing-library/react-native';
import { Text, View, StyleSheet } from 'react-native';
import { ThemeContext } from '../../theme/ThemeProvider';
import { palettes } from '../../theme/tokens';
import { resolveM3Palette } from '../../theme/m3Tokens';
import { M3Button } from './M3Button';
import { M3IconButton } from './M3IconButton';
import { M3Fab } from './M3Fab';
import { M3Switch } from './M3Switch';
import { M3Badge } from './M3Badge';

const icon = (color: string) => <Text style={{ color }}>图标</Text>;

for (const skin of ['porcelain', 'kiroween'] as const) {
  for (const scheme of ['light', 'dark'] as const) {
    const c = resolveM3Palette(skin, scheme);
    const wrap = (children: React.ReactNode) => <ThemeContext.Provider value={{
      mode: scheme, scheme, skin, colors: palettes[scheme], reduceMotion: true,
      setMode: () => {}, m3Colors: c,
    }}>{children}</ThemeContext.Provider>;

    it(`${skin}/${scheme} renders every variant with semantic roles (visual snapshot)`, async () => {
      const screen = await render(wrap(<View>
        {(['filled', 'tonal', 'outlined', 'text'] as const).map(variant =>
          <M3Button key={variant} label={variant} variant={variant} leadingIcon={icon} />)}
        <M3Button label="禁用" disabled />
        {(['standard', 'filled', 'toggle-selected'] as const).map(variant =>
          <M3IconButton key={variant} accessibilityLabel={variant} variant={variant} icon={icon} />)}
        <M3Fab accessibilityLabel="写信" icon={icon} />
        <M3Fab accessibilityLabel="小号" icon={icon} small />
        <M3Fab accessibilityLabel="扩展" icon={icon} label="写新邮件" />
        <M3Switch accessibilityLabel="关闭" />
        <M3Switch accessibilityLabel="开启" value />
        <M3Badge /><M3Badge count={1} /><M3Badge count={100} />
      </View>));
      expect(screen.toJSON()).toMatchSnapshot();
      expect(StyleSheet.flatten(screen.getByText('filled').props.style).color).toBe(c.onPrimary);
      expect(StyleSheet.flatten(screen.getByText('tonal').props.style).color).toBe(c.onSecondaryContainer);
      expect(StyleSheet.flatten(screen.getByText('99+').props.style).color).toBe(c.onErrorContainer);
    });


  }
}

it('dispatches enabled actions and blocks disabled actions, including controlled switch', async () => {
  const onPress = jest.fn();
  const change = jest.fn();
  const screen = await render(<View>
    <M3Button label="动作" onPress={onPress} />
    <M3Button label="不可用" onPress={onPress} disabled />
    <M3IconButton accessibilityLabel="图标动作" icon={icon} onPress={onPress} disabled />
    <M3Fab accessibilityLabel="写信" icon={icon} onPress={onPress} disabled />
    <M3Switch accessibilityLabel="切换" value={false} onValueChange={change} />
    <M3Switch accessibilityLabel="禁用开关" value onValueChange={change} disabled />
  </View>);
  await fireEvent.press(screen.getByRole('button', { name: '动作' }));
  for (const name of ['不可用', '图标动作', '写信']) {
    await fireEvent.press(screen.getByRole('button', { name }));
  }
  expect(onPress).toHaveBeenCalledTimes(1);
  await fireEvent.press(screen.getByRole('switch', { name: '切换' }));
  expect(change).toHaveBeenCalledWith(true);
  expect(screen.getByRole('switch', { name: '切换' }).props.accessibilityState.checked).toBe(false);
  await fireEvent.press(screen.getByRole('switch', { name: '禁用开关' }));
  expect(change).toHaveBeenCalledTimes(1);
  await screen.rerender(<M3Switch accessibilityLabel="切换" value onValueChange={change} />);
  await fireEvent.press(screen.getByRole('switch', { name: '切换' }));
  expect(change).toHaveBeenLastCalledWith(false);
});

it('keeps numeric badges bounded and honors a descriptive TalkBack label', async () => {
  const screen = await render(<View><M3Badge count={-1} /><M3Badge count={99} />
    <M3Badge count={150} accessibilityLabel="150 封待审批邮件" /></View>);
  expect(screen.getByText('0')).toBeTruthy();
  expect(screen.getByText('99')).toBeTruthy();
  expect(screen.getByLabelText('150 封待审批邮件')).toBeTruthy();
});
