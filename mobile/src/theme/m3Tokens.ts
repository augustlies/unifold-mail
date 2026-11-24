import type { TextStyle } from 'react-native';
import { kiroweenLight, kiroweenDark, type ThemeColors, type ThemeSkin, type ResolvedScheme } from './tokens';

/** M31：DESIGN-M3.md 原值；与旧白瓷令牌双轨并存。 */
export const m3Light = {
  primary: '#1B3B8B',
  onPrimary: '#FFFFFF',
  primaryContainer: '#DBE2F9',
  onPrimaryContainer: '#0D1E52',
  secondary: '#575E73',
  onSecondary: '#FFFFFF',
  secondaryContainer: '#DCE1F1',
  onSecondaryContainer: '#141B2E',
  tertiary: '#6D5494',
  onTertiary: '#FFFFFF',
  tertiaryContainer: '#E9DFFF',
  onTertiaryContainer: '#241155',
  error: '#B3261E',
  onError: '#FFFFFF',
  errorContainer: '#F9DEDC',
  onErrorContainer: '#410E0B',
  surface: '#FDFDFB',
  onSurface: '#1A1B20',
  onSurfaceVariant: '#464A54',
  surfaceContainerLowest: '#FFFFFF',
  surfaceContainerLow: '#F7F8FA',
  surfaceContainer: '#F1F3F7',
  surfaceContainerHigh: '#EAEDF2',
  surfaceContainerHighest: '#E3E7EE',
  outline: '#767B87',
  outlineVariant: '#C4C9D4',
  inverseSurface: '#2E3140',
  inverseOnSurface: '#F0F1F7',
  inversePrimary: '#B7C5ED',
  scrim: '#000000',
} as const;

export const m3Dark = {
  primary: '#B7C5ED',
  onPrimary: '#20305E',
  primaryContainer: '#2F4388',
  onPrimaryContainer: '#D7DFF7',
  secondary: '#C0C6D8',
  onSecondary: '#293043',
  secondaryContainer: '#3F4459',
  onSecondaryContainer: '#DBE2F3',
  tertiary: '#D3BBEF',
  onTertiary: '#3A2660',
  tertiaryContainer: '#513E7A',
  onTertiaryContainer: '#EAE0FF',
  error: '#F2B8B5',
  onError: '#601410',
  errorContainer: '#8C1D18',
  onErrorContainer: '#F9DEDC',
  surface: '#121319',
  onSurface: '#E2E3EB',
  onSurfaceVariant: '#C5C8D4',
  surfaceContainerLowest: '#0C0E14',
  surfaceContainerLow: '#1A1C23',
  surfaceContainer: '#1F2129',
  surfaceContainerHigh: '#292B34',
  surfaceContainerHighest: '#34363F',
  outline: '#9095A3',
  outlineVariant: '#3F434F',
  inverseSurface: '#E2E3EB',
  inverseOnSurface: '#2E3140',
  inversePrimary: '#1B3B8B',
  scrim: '#000000',
} as const;

export type M3Colors = { readonly [K in keyof typeof m3Light]: string };

export const m3Typography = {
  displayLg: { fontSize: 57, fontWeight: '400', lineHeight: 64, letterSpacing: 0 },
  displayMd: { fontSize: 45, fontWeight: '400', lineHeight: 52, letterSpacing: -0.25 },
  displaySm: { fontSize: 36, fontWeight: '400', lineHeight: 44, letterSpacing: -0.25 },
  headlineLg: { fontSize: 32, fontWeight: '400', lineHeight: 40, letterSpacing: 0 },
  headlineMd: { fontSize: 28, fontWeight: '400', lineHeight: 36, letterSpacing: 0 },
  headlineSm: { fontSize: 24, fontWeight: '400', lineHeight: 32, letterSpacing: 0 },
  titleLg: { fontSize: 22, fontWeight: '400', lineHeight: 28, letterSpacing: 0 },
  titleMd: { fontSize: 16, fontWeight: '500', lineHeight: 24, letterSpacing: 0.15 },
  titleSm: { fontSize: 14, fontWeight: '500', lineHeight: 20, letterSpacing: 0.1 },
  bodyLg: { fontSize: 16, fontWeight: '400', lineHeight: 24, letterSpacing: 0.5 },
  bodyMd: { fontSize: 14, fontWeight: '400', lineHeight: 20, letterSpacing: 0.25 },
  bodySm: { fontSize: 12, fontWeight: '400', lineHeight: 16, letterSpacing: 0.4 },
  labelLg: { fontSize: 14, fontWeight: '500', lineHeight: 20, letterSpacing: 0.1 },
  labelMd: { fontSize: 12, fontWeight: '500', lineHeight: 16, letterSpacing: 0.5 },
  labelSm: { fontSize: 11, fontWeight: '500', lineHeight: 16, letterSpacing: 0.5 },
} as const satisfies Record<string, TextStyle>;

export const m3Shape = {
  cornerXs: 4,
  cornerSm: 8,
  cornerMd: 12,
  cornerLg: 16,
  cornerXl: 28,
  cornerFull: 9999,
} as const;

export const m3Spacing = {
  base: 4,
  xs2: 8,
  xs: 12,
  sm: 16,
  md: 24,
  lg: 32,
  xl: 48,
  xxl: 64,
} as const;

export const m3Elevation = {
  level0: 0,
  level1: 1,
  level2: 3,
  level3: 6,
  level4: 8,
  level5: 12,
} as const;

export const m3StateLayer = {
  hover: 0.08,
  focus: 0.12,
  pressed: 0.12,
  dragged: 0.16,
} as const;

export const m3Motion = {
  durationFast: 150,
  durationStandard: 300,
  easingStandard: [0.2, 0, 0, 1],
  easingDecelerate: [0.05, 0.7, 0.1, 1],
  easingAccelerate: [0.3, 0, 0.8, 0.15],
} as const;

/** 同一皮肤色值映射进角色槽位；不生成、不调整颜色。 */
function mapKiroween(c: ThemeColors, dark: boolean): M3Colors {
  return {
    primary: c.primary, onPrimary: c.onPrimary,
    primaryContainer: c.accentSoft, onPrimaryContainer: c.text,
    secondary: c.accent, onSecondary: c.onAccent,
    secondaryContainer: c.selected, onSecondaryContainer: c.text,
    tertiary: c.success, onTertiary: c.onPrimary,
    tertiaryContainer: c.successSoft, onTertiaryContainer: c.success,
    error: c.destructive, onError: c.onDestructive,
    errorContainer: c.destructiveSoft, onErrorContainer: c.destructive,
    surface: c.background, onSurface: c.text, onSurfaceVariant: c.textMuted,
    surfaceContainerLowest: c.sidebar, surfaceContainerLow: c.reading,
    surfaceContainer: c.surface, surfaceContainerHigh: c.raised,
    surfaceContainerHighest: c.surfaceVariant,
    outline: c.inputBorder, outlineVariant: c.rim,
    inverseSurface: dark ? kiroweenLight.surface : kiroweenDark.surface,
    inverseOnSurface: dark ? kiroweenLight.text : kiroweenDark.text,
    inversePrimary: dark ? kiroweenLight.primary : kiroweenDark.primary,
    scrim: c.scrim,
  };
}

export const m3SkinPalettes: Record<ThemeSkin, Record<ResolvedScheme, M3Colors>> = {
  porcelain: { light: m3Light, dark: m3Dark },
  kiroween: {
    light: mapKiroween(kiroweenLight, false),
    dark: mapKiroween(kiroweenDark, true),
  },
};

/** 使用现有皮肤与深浅模式解析结果，不参与主题持久化。 */
export function resolveM3Palette(skin: ThemeSkin, scheme: ResolvedScheme): M3Colors {
  return m3SkinPalettes[skin][scheme];
}
