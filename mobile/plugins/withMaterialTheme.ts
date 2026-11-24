import { withAndroidStyles, type ConfigPlugin } from 'expo/config-plugins';

const withMaterialTheme: ConfigPlugin = config => withAndroidStyles(config, mod => {
  const theme = mod.modResults.resources.style?.find(style => style.$.name === 'AppTheme');
  if (!theme) throw new Error('无法设置 Material 3 父主题：styles.xml 缺少 AppTheme');
  theme.$.parent = 'Theme.Material3.DayNight.NoActionBar';
  return mod;
});

export default withMaterialTheme;
