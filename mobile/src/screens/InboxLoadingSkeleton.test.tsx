import { render } from '@testing-library/react-native';

import { m3Light, m3Dark } from '../theme/m3Tokens';
import { ThemeContext, type ThemeContextValue } from '../theme/ThemeProvider';
import { light } from '../theme/tokens';
import { InboxLoadingSkeleton } from './InboxLoadingSkeleton';

jest.mock('lucide-react-native', () => new Proxy({}, { get: () => () => null }));

const theme: ThemeContextValue = { mode: 'light', scheme: 'light', colors: light, m3Colors: m3Light, reduceMotion: false, setMode: () => {} };

test('首屏取信时显示稳定的邮件行骨架', async () => {
  const { getByTestId } = await render(
    <ThemeContext.Provider value={theme}>
      <InboxLoadingSkeleton />
    </ThemeContext.Provider>,
  );

  expect(getByTestId('inbox-loading-skeleton')).toBeTruthy();
  expect(getByTestId('inbox-loading-row-0')).toBeTruthy();
  expect(getByTestId('inbox-loading-row-5')).toBeTruthy();
});
