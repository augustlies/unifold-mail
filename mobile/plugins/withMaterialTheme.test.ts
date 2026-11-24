import withMaterialTheme from './withMaterialTheme';
import { withAndroidStyles } from 'expo/config-plugins';

jest.mock('expo/config-plugins', () => ({ withAndroidStyles: jest.fn() }));

function apply(styles: object[]) {
  withMaterialTheme({ name: 'test', slug: 'test' });
  const action = jest.mocked(withAndroidStyles).mock.lastCall![1];
  return action({ modResults: { resources: { style: styles } } } as Parameters<typeof action>[0]);
}

test('重复应用只替换 AppTheme 的 parent，保留窗口属性与启动屏', () => {
  const item = [{ $: { name: 'android:windowBackground' }, _: '@color/background' }];
  const splash = { $: { name: 'Theme.App.SplashScreen', parent: 'Theme.SplashScreen' } };
  const styles = [splash, { $: { name: 'AppTheme', parent: 'Theme.AppCompat' }, item }];
  apply(styles);
  apply(styles);
  expect(styles).toEqual([
    { $: { name: 'Theme.App.SplashScreen', parent: 'Theme.SplashScreen' } },
    { $: { name: 'AppTheme', parent: 'Theme.Material3.DayNight.NoActionBar' }, item },
  ]);
});

test('缺失 AppTheme 时不误改其他主题', () => {
  expect(() => apply([])).toThrow('缺少 AppTheme');
});
