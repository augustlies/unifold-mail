import { fireEvent, render, within } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { m3Light, m3Dark } from '../../theme/m3Tokens';
import { ThemeContext, type ThemeContextValue } from '../../theme/ThemeProvider';
import { light } from '../../theme/tokens';
import { SettingsScreen } from '../SettingsScreen';

jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);
jest.mock('lucide-react-native', () => {
  const { View } = jest.requireActual('react-native');
  const Icon = () => <View />;
  return { Mail: Icon, Shield: Icon, Palette: Icon, Bell: Icon, Sparkles: Icon,
    KeyRound: Icon, FileText: Icon, Database: Icon, Info: Icon, ChevronRight: Icon };
});

function theme(): ThemeContextValue {
  return { mode: 'light', scheme: 'light', colors: light, m3Colors: m3Light, reduceMotion: false, setMode: jest.fn() };
}

test('一级设置目录列出九个分组并把每项导航到对应二级页', async () => {
  const opened: string[] = [];
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const view = await render(
    <ThemeContext.Provider value={theme()}>
      <QueryClientProvider client={queryClient}>
        <SettingsScreen client={null} onOpenSection={(section) => opened.push(section)} />
      </QueryClientProvider>
    </ThemeContext.Provider>,
  );
  for (const [group, ids] of Object.entries({ 'mail-ai': ['accounts', 'ai', 'tokens', 'audit'], prefs: ['appearance', 'notifications'], system: ['security', 'storage', 'about'] })) {
    const card = within(view.getByTestId(`settings-group-${group}`));
    expect(card.getAllByRole('button')).toHaveLength(ids.length);
    for (const id of ids) expect(card.getByTestId(`settings-section-${id}`)).toBeTruthy();
  }
  const ids = ['accounts', 'security', 'appearance', 'notifications', 'ai', 'tokens', 'audit', 'storage', 'about'];
  for (const id of ids) expect(view.getByTestId(`settings-section-${id}`)).toBeTruthy();
  for (const id of ids) fireEvent.press(view.getByTestId(`settings-section-${id}`));
  expect(opened).toEqual(ids);
  expect(view.getByTestId('logout-local')).toBeTruthy();
});
