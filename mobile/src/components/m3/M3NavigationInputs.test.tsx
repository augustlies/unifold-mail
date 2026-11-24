jest.mock('lucide-react-native', () => ({ Search: () => null, SlidersHorizontal: () => null, X: () => null }));
import { fireEvent, render, within } from '@testing-library/react-native';
import { Text } from 'react-native';
import { ThemeContext } from '../../theme/ThemeProvider';
import { resolveM3Palette } from '../../theme/m3Tokens';
import { palettes } from '../../theme/tokens';
import { M3Badge } from './M3Badge';
import { M3BottomSheet } from './M3BottomSheet';
import { M3NavBar } from './M3NavBar';
import { M3SearchBar } from './M3SearchBar';
import { M3TextField } from './M3TextField';
import { M3TopAppBar } from './M3TopAppBar';

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 24, bottom: 20, left: 8, right: 8 }),
}));

const icon = (color: string) => <Text style={{ color }}>图标</Text>;

for (const skin of ['porcelain', 'kiroween'] as const) {
  for (const scheme of ['light', 'dark'] as const) {
    const colors = resolveM3Palette(skin, scheme);
    const wrap = (children: React.ReactNode) => <ThemeContext.Provider value={{ skin, scheme,
      mode: scheme, m3Colors: colors, colors: palettes[scheme], reduceMotion: true,
      setMode: jest.fn() }}>{children}</ThemeContext.Provider>;

    it(`${skin}/${scheme}: 顶栏的双行、动作与滚动层级`, async () => {
      const action = jest.fn();
      const bar = (elevated: boolean) => wrap(<M3TopAppBar title="收件箱" subtitle="所有账号" elevated={elevated}
        leadingAction={{ icon, accessibilityLabel: '返回', onPress: action }}
        trailingActions={[{ id: 'menu', icon, accessibilityLabel: '更多', onPress: action }]} />);
      const screen = await render(bar(false));
      const heading = screen.getByRole('header', { name: '收件箱' });
      expect(heading).toHaveStyle({ fontSize: 22, color: colors.onSurface });
      expect(heading.parent?.parent).toHaveStyle({ minHeight: 64 });
      expect(heading.parent?.parent?.parent).toHaveStyle({ backgroundColor: colors.surface, elevation: 0, paddingTop: 24 });
      expect(screen.getByText('所有账号')).toHaveStyle({ fontSize: 12, color: colors.onSurfaceVariant });
      await fireEvent.press(screen.getByRole('button', { name: '返回' }));
      await fireEvent.press(screen.getByRole('button', { name: '更多' }));
      expect(action).toHaveBeenCalledTimes(2);
      await screen.rerender(bar(true));
      expect(screen.getByRole('header').parent?.parent?.parent).toHaveStyle({ backgroundColor: colors.surfaceContainer, elevation: 3 });
    });

    it(`${skin}/${scheme}: 搜索栏转发输入、聚焦及尾随动作`, async () => {
      const change = jest.fn(), focus = jest.fn(), filter = jest.fn();
      const bar = (value: string) => wrap(<M3SearchBar value={value} onTextChange={change} onFocus={focus}
        placeholder="搜索邮件" clearLabel="清除搜索" filter={{ accessibilityLabel: '筛选', onPress: filter }} />);
      const screen = await render(bar(''));
      const input = screen.getByLabelText('搜索邮件');
      expect(input.parent).toHaveStyle({ minHeight: 56, backgroundColor: colors.surfaceContainerHighest });
      expect(input).toHaveStyle({ fontSize: 16, color: colors.onSurface });
      expect(screen.queryByRole('button', { name: '清除搜索' })).toBeNull();
      await fireEvent(input, 'focus');
      expect(focus).toHaveBeenCalledTimes(1);
      await fireEvent.changeText(input, '示例');
      expect(change).toHaveBeenLastCalledWith('示例');
      await screen.rerender(bar('示例'));
      await fireEvent.press(screen.getByRole('button', { name: '清除搜索' }));
      expect(change).toHaveBeenLastCalledWith('');
      await fireEvent.press(screen.getByRole('button', { name: '筛选' }));
      expect(filter).toHaveBeenCalledTimes(1);
    });

    it(`${skin}/${scheme}: 导航栏选中语义、角标和路由`, async () => {
      const navigate = jest.fn();
      const screen = await render(wrap(<M3NavBar activeRoute="approval" onNavigate={navigate} destinations={[
        { route: 'inbox', label: '邮件', icon },
        { route: 'approval', label: '审批', icon, badge: <M3Badge count={2} />, accessibilityLabel: '审批，2 项待处理' },
        { route: 'profile', label: '我的', icon },
      ]} />));
      const selected = screen.getByRole('tab', { selected: true, name: '审批，2 项待处理' });
      expect(selected).toHaveStyle({ minWidth: 64, minHeight: 80 });
      expect(within(selected).getByText('审批', { includeHiddenElements: true })).toHaveStyle({ color: colors.onSecondaryContainer });
      expect(within(selected).getByText('2', { includeHiddenElements: true })).toHaveStyle({ color: colors.onErrorContainer });
      expect(screen.getByText('邮件', { includeHiddenElements: true })).toHaveStyle({ color: colors.onSurfaceVariant });
      await fireEvent.press(screen.getByRole('tab', { name: '邮件', selected: false }));
      expect(navigate).toHaveBeenCalledWith('inbox');
    });

    it(`${skin}/${scheme}: 底部面板支持遮罩和系统返回`, async () => {
      const dismiss = jest.fn();
      const sheet = (visible: boolean) => wrap(<M3BottomSheet visible={visible} onClose={dismiss} dismissLabel="关闭面板">
        <Text>文件夹列表</Text></M3BottomSheet>);
      const screen = await render(sheet(false));
      expect(screen.queryByText('文件夹列表')).toBeNull();
      await screen.rerender(sheet(true));
      expect(screen.getByText('文件夹列表').parent?.parent?.parent).toHaveStyle({
        backgroundColor: colors.surfaceContainerLow, borderTopLeftRadius: 16, paddingBottom: 20,
      });
      await fireEvent.press(screen.getByRole('button', { name: '关闭面板' }));
      expect(dismiss).toHaveBeenCalledTimes(1);
    });

    it(`${skin}/${scheme}: 多行输入、浮标与焦点描边`, async () => {
      const change = jest.fn(), focus = jest.fn(), blur = jest.fn();
      const field = (value: string) => wrap(<M3TextField label="收件人" value={value} multiline focusable
        onChangeText={change} onFocus={focus} onBlur={blur} />);
      const screen = await render(field(''));
      const input = screen.getByLabelText('收件人');
      expect(input.props).toMatchObject({ placeholder: '收件人', multiline: true, focusable: true });
      expect(input.parent).toHaveStyle({ minHeight: 56, borderColor: colors.outline, borderWidth: 1 });
      await fireEvent(input, 'focus', {});
      expect(input.parent).toHaveStyle({ borderColor: colors.primary, borderWidth: 2 });
      expect(focus).toHaveBeenCalledTimes(1);
      await fireEvent.changeText(input, '示例');
      expect(change).toHaveBeenCalledWith('示例');
      await screen.rerender(field('示例'));
      await fireEvent(input, 'blur', {});
      expect(blur).toHaveBeenCalledTimes(1);
      expect(screen.getByText('收件人', { includeHiddenElements: true })).toHaveStyle({ color: colors.onSurfaceVariant, fontSize: 12 });
    });
  }
}
