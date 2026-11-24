import { fireEvent, render } from '@testing-library/react-native';
import { Text, View } from 'react-native';
import { ThemeContext } from '../../theme/ThemeProvider';
import { palettes } from '../../theme/tokens';
import { resolveM3Palette } from '../../theme/m3Tokens';
import { M3Card } from './M3Card';
import { M3Dialog } from './M3Dialog';
import { M3FilterChip } from './M3FilterChip';
import { M3ListItem } from './M3ListItem';
import { M3Snackbar } from './M3Snackbar';

jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 24, bottom: 20, left: 0, right: 0 }) }));

for (const skin of ['porcelain', 'kiroween'] as const) {
  for (const scheme of ['light', 'dark'] as const) {
    it(`${skin}/${scheme}: containers use semantic roles and dispatch actions`, async () => {
      const colors = resolveM3Palette(skin, scheme);
      const action = jest.fn();
      const dismiss = jest.fn();
      const screen = await render(<ThemeContext.Provider value={{ scheme, mode: scheme, skin,
        m3Colors: colors, colors: palettes[scheme], reduceMotion: false, setMode: jest.fn() }}>
        <View>
          {(['filled', 'outlined', 'elevated'] as const).map(variant => <M3Card variant={variant} key={variant}>
            <Text>{variant}</Text></M3Card>)}
          <M3FilterChip label="选中" selected onPress={action} />
          <M3FilterChip label="未选" selected={false} onPress={action} />
          <M3ListItem headline="标题" supporting="说明" onPress={action} divider />
          <M3Snackbar message="消息" actionLabel="撤销" onAction={action} onDismiss={dismiss} />
          <M3Dialog visible title="决定" body="正文" onDismiss={dismiss} actions={[{ label: '确认', onPress: action }]} />
        </View>
      </ThemeContext.Provider>);
      expect(screen.getByText('filled').parent).toHaveStyle({ backgroundColor: colors.surfaceContainerHighest });
      expect(screen.getByText('outlined').parent).toHaveStyle({ borderColor: colors.outlineVariant, borderWidth: 1 });
      expect(screen.getByText('elevated').parent).toHaveStyle({ backgroundColor: colors.surfaceContainerLow, elevation: 1 });
      expect(screen.getByText('选中')).toHaveStyle({ color: colors.onSecondaryContainer });
      expect(screen.getByText('未选')).toHaveStyle({ color: colors.onSurfaceVariant });
      expect(screen.getByText('说明')).toHaveStyle({ color: colors.onSurfaceVariant });
      expect(screen.getByText('消息').parent).toHaveStyle({ bottom: 36, backgroundColor: colors.inverseSurface });
      expect(screen.getByText('撤销')).toHaveStyle({ color: colors.inversePrimary });
      expect(screen.getByText('决定')).toHaveStyle({ color: colors.onSurface });
      await fireEvent.press(screen.getByRole('button', { selected: true }));
      for (const label of ['标题', '撤销', '确认']) await fireEvent.press(screen.getByText(label));
      expect(action).toHaveBeenCalledTimes(4);
      expect(dismiss).toHaveBeenCalledTimes(1);
    });
  }
}

it('replaces the snackbar timeout and cancels it on unmount', async () => {
  jest.useFakeTimers();
  try {
    const dismiss = jest.fn();
    const screen = await render(<M3Snackbar message="一" durationMs={50} onDismiss={dismiss} />);
    jest.advanceTimersByTime(49);
    await screen.rerender(<M3Snackbar message="二" durationMs={100} onDismiss={dismiss} />);
    jest.advanceTimersByTime(99);
    expect(dismiss).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1);
    expect(dismiss).toHaveBeenCalledTimes(1);
    await screen.rerender(<M3Snackbar message="三" onDismiss={dismiss} />);
    await screen.unmount();
    jest.advanceTimersByTime(4000);
    expect(dismiss).toHaveBeenCalledTimes(1);
  } finally { jest.useRealTimers(); }
});
