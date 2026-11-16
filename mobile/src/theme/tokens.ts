/**
 * 归一（Unifold）安卓设计令牌。
 *
 * 数值全部取自仓库根 `DESIGN.md`（hex 为准；与 `docs/design/web/TOKENS.md`
 * 不一致时以 TOKENS.md 为准）。浅色 `light` 是 DESIGN.md 的默认纯白底，
 * `cream` 是 DESIGN.md 说的「可选米色」——取网页端 `.theme-cream` 的
 * `--bg`/`--surface`/`--hover`（#F6F4F0 / #FFFCF8 / #F3F0EB），深色 `dark`
 * 照 DESIGN.md 深色列。组件里只准引用这里的语义角色，不准散落自造 hex。
 */

/** 最小触控目标（安卓 Material 3：48×48dp）。 */
export const MIN_TOUCH_SIZE = 48;
/** 圆角：DESIGN.md `--radius: 0.375rem` = 6px。 */
export const RADIUS = 6;
/** 间距网格：4dp。 */
export const SPACING = 4;

/** 4dp 网格上的常用间距。 */
export const space = {
  xs: SPACING,
  sm: SPACING * 2,
  md: SPACING * 3,
  lg: SPACING * 4,
  xl: SPACING * 6,
  xxl: SPACING * 8,
} as const;

/** 主题模式：跟随系统，或手动锁定某套调色板。 */
export type ThemeMode = 'system' | 'light' | 'cream' | 'dark';
/** 解析后的调色板名（`system` 会落到 `light` 或 `dark`）。 */
export type ResolvedScheme = 'light' | 'cream' | 'dark';

/** Material 3 语义角色（颜色），每套调色板都必须给全。 */
export interface ThemeColors {
  background: string;
  surface: string;
  surfaceVariant: string;
  selected: string;
  text: string;
  textMuted: string;
  textFaint: string;
  primary: string;
  onPrimary: string;
  accent: string;
  onAccent: string;
  accentSoft: string;
  outline: string;
  inputBorder: string;
  destructive: string;
  onDestructive: string;
  destructiveSoft: string;
  success: string;
  successSoft: string;
  successDot: string;
  warning: string;
  warningSoft: string;
  warningDot: string;
  brandInk: string;
  logoTile: string;
}

/** 浅色（DESIGN.md 默认纯白底）。 */
export const light: ThemeColors = {
  background: '#FFFFFF',
  surface: '#FFFFFF',
  surfaceVariant: '#F5F5F5',
  selected: '#EBE6DF',
  text: '#1A1816',
  textMuted: '#5C5854',
  textFaint: '#8A8580',
  primary: '#1A1816',
  onPrimary: '#FFFFFF',
  accent: '#2E2963',
  onAccent: '#FFFFFF',
  accentSoft: '#ECEAF3',
  outline: '#E8E4DE',
  inputBorder: '#D9D4CC',
  destructive: '#A8432A',
  onDestructive: '#FFFFFF',
  destructiveSoft: '#F6E7E1',
  success: '#4F6B4C',
  successSoft: '#E9EFE6',
  successDot: '#8FAA88',
  warning: '#8A5A12',
  warningSoft: '#F7ECD9',
  warningDot: '#D9A456',
  brandInk: '#2A254E',
  logoTile: '#FFFCF8',
};

/** 米色浅色（网页 `.theme-cream`：暖米白底 + 米白卡片）。 */
export const cream: ThemeColors = {
  background: '#F6F4F0',
  surface: '#FFFCF8',
  surfaceVariant: '#F3F0EB',
  selected: '#EBE6DF',
  text: '#1A1816',
  textMuted: '#5C5854',
  textFaint: '#8A8580',
  primary: '#1A1816',
  onPrimary: '#FFFCF8',
  accent: '#2E2963',
  onAccent: '#FFFCF8',
  accentSoft: '#ECEAF3',
  outline: '#E8E4DE',
  inputBorder: '#D9D4CC',
  destructive: '#A8432A',
  onDestructive: '#FFFCF8',
  destructiveSoft: '#F6E7E1',
  success: '#4F6B4C',
  successSoft: '#E9EFE6',
  successDot: '#8FAA88',
  warning: '#8A5A12',
  warningSoft: '#F7ECD9',
  warningDot: '#D9A456',
  brandInk: '#2A254E',
  logoTile: '#FFFCF8',
};

/** 深色（DESIGN.md 深色列；深色是一等公民）。 */
export const dark: ThemeColors = {
  background: '#121110',
  surface: '#181716',
  surfaceVariant: '#1E1C1B',
  selected: '#2C2A28',
  text: '#EDEDED',
  textMuted: '#A39E98',
  textFaint: '#7A7570',
  primary: '#EDEDED',
  onPrimary: '#121110',
  accent: '#A9A3E0',
  onAccent: '#121110',
  accentSoft: '#24213A',
  outline: '#2C2A28',
  inputBorder: '#3C3936',
  destructive: '#E58C6F',
  onDestructive: '#121110',
  destructiveSoft: '#33201A',
  success: '#9DB894',
  successSoft: '#1F2A1E',
  successDot: '#8FAA88',
  warning: '#E2B36C',
  warningSoft: '#2E2414',
  warningDot: '#D9A456',
  brandInk: '#8A84C6',
  logoTile: '#E4E0D9',
};

/** 三套调色板。 */
export const palettes: Record<ResolvedScheme, ThemeColors> = { light, cream, dark };

/** 主题模式选项（设置页与预览页共用）。 */
export const THEME_MODES: readonly ThemeMode[] = ['system', 'light', 'cream', 'dark'];

/** 把主题模式与系统深浅色合成为生效调色板：`system` 跟随系统，其余锁定。 */
export function resolveScheme(mode: ThemeMode, system: 'light' | 'dark' | null | undefined): ResolvedScheme {
  if (mode === 'system') return system === 'dark' ? 'dark' : 'light';
  return mode;
}
