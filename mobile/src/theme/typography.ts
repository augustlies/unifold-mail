/**
 * 归一（Unifold）安卓 Material 3 字阶。
 *
 * 字号一律按 `sp` 交给 React Native（不设 `allowFontScaling: false`），
 * 随系统字体缩放；行高：正文 1.5、标题 1.3、标签 1.4（DESIGN.md）。
 * 标题用衬线（DESIGN.md 的 `font-serif`），正文/按钮用无衬线，邮箱地址、
 * 令牌与代码用等宽。
 *
 * 唯一的打包字体是 Kiroween 皮肤的大标题字族 Creepster（SIL OFL-1.1，见
 * `mobile/assets/fonts/kiroween/`）：只在 `skin === 'kiroween'` 下由
 * `ThemeProvider` 用 Expo 自带的 `expo-font` 加载，且只套给纯拉丁/英文标题；
 * 含汉字（或任何 Creepster 没有的字形）的标题一律交回系统字体，不会出方块。
 */
import type { TextStyle } from 'react-native';

import type { ThemeSkin } from './tokens';

/** 系统字族（安卓：Roboto / Noto Serif / monospace）。 */
export const fontFamily = {
  sans: 'sans-serif',
  serif: 'serif',
  mono: 'monospace',
} as const;

/** 行高倍数：标题 1.3、正文 1.5、标签 1.4。 */
export const LINE_HEIGHT = { heading: 1.3, body: 1.5, label: 1.4 } as const;

/** 数字一律等宽对齐（DESIGN.md：计数、时间、表格数字用 tabular-nums）。 */
export const tabularNums: TextStyle = { fontVariant: ['tabular-nums'] };

const heading = (fontSize: number, fontWeight: TextStyle['fontWeight']): TextStyle => ({
  fontFamily: fontFamily.serif,
  fontSize,
  lineHeight: Math.round(fontSize * LINE_HEIGHT.heading),
  fontWeight,
  letterSpacing: Math.round(fontSize * 0.01 * 10) / 10,
});

const title = (fontSize: number): TextStyle => ({
  fontFamily: fontFamily.sans,
  fontSize,
  lineHeight: Math.round(fontSize * LINE_HEIGHT.heading),
  fontWeight: '600',
});

const body = (fontSize: number): TextStyle => ({
  fontFamily: fontFamily.sans,
  fontSize,
  lineHeight: Math.round(fontSize * LINE_HEIGHT.body),
  fontWeight: '400',
});

const label = (fontSize: number): TextStyle => ({
  fontFamily: fontFamily.sans,
  fontSize,
  lineHeight: Math.round(fontSize * LINE_HEIGHT.label),
  fontWeight: '500',
  letterSpacing: 0.1,
});

/** Material 3 字阶（Display / Headline / Title / Body / Label 各三档）。 */
export const typeScale = {
  displayLarge: heading(57, '700'),
  displayMedium: heading(45, '700'),
  displaySmall: heading(36, '700'),
  headlineLarge: heading(32, '700'),
  headlineMedium: heading(28, '700'),
  headlineSmall: heading(24, '700'),
  titleLarge: title(22),
  titleMedium: title(16),
  titleSmall: title(14),
  bodyLarge: body(16),
  bodyMedium: body(14),
  bodySmall: body(12),
  labelLarge: label(14),
  labelMedium: label(12),
  labelSmall: label(11),
} as const satisfies Record<string, TextStyle>;

/** 字阶角色名。 */
export type TypeRole = keyof typeof typeScale;

/**
 * Kiroween 皮肤的大标题字族（Creepster，SIL OFL-1.1）。
 * 这个名字既是 `expo-font` 注册名，也是 `fontFamily` 用的名字，两处必须一致。
 */
export const KIROWEEN_FONT_FAMILY = 'Creepster';

/**
 * Creepster 的行高比衬线字更高：1.38 倍留出上下沿，系统字号放大到 1.3 倍也不切顶。
 */
export const KIROWEEN_LINE_HEIGHT = 1.38;

/**
 * Creepster 只覆盖拉丁字母：ASCII 与拉丁补充字母（`À-ÿ`）以外的任何字都算「字体没有」，
 * 包括汉字、假名、谚文、全角标点、弯引号、破折号、`·` 与颜文字。安卓对自定义字体的
 * 缺字回退不可靠（会直接出方块），所以这类标题一律整段交回系统字体。
 */
const NON_LATIN_PATTERN = /[^\u0000-\u007f\u00c0-\u00ff]/;

/** 这段文本里有没有 Creepster 覆盖不到的字（中文/日文/韩文/全角标点/emoji…）。 */
export function needsSystemFont(text: string): boolean {
  return NON_LATIN_PATTERN.test(text);
}

/** 大标题换字族的条件。 */
export interface KiroweenHeadingOptions {
  /** 当前皮肤：只有 `kiroween` 才换字族，白瓷（`porcelain`）永远原样。 */
  skin?: ThemeSkin;
  /** 字体是否已在本次运行里加载成功；没加载好就继续用系统字体，绝不等待、绝不留白。 */
  fontLoaded?: boolean;
}

/**
 * 大标题该用的字族：`undefined` 表示沿用样式里的系统字族。
 * 只有「Kiroween 皮肤 + 字体已加载 + 标题非空 + 纯拉丁」四条同时成立才返回 Creepster。
 */
export function kiroweenHeadingFont(
  text: string | null | undefined,
  options: KiroweenHeadingOptions = {},
): string | undefined {
  if (options.skin !== 'kiroween' || !options.fontLoaded) return undefined;
  const value = (text ?? '').trim();
  if (value.length === 0 || needsSystemFont(value)) return undefined;
  return KIROWEEN_FONT_FAMILY;
}

/**
 * 把大标题样式换成 Kiroween 字族（纯拉丁标题）：字族换 Creepster、行高放宽到 1.38 倍，
 * 其余（随系统缩放的 sp 字号、字重、字距）照旧；中文标题与白瓷原样返回。
 */
export function kiroweenHeadingStyle(
  style: TextStyle,
  text: string | null | undefined,
  options: KiroweenHeadingOptions = {},
): TextStyle {
  const family = kiroweenHeadingFont(text, options);
  if (!family) return style;
  const fontSize = style.fontSize ?? 24;
  return { ...style, fontFamily: family, lineHeight: Math.round(fontSize * KIROWEEN_LINE_HEIGHT) };
}

/**
 * 加载 Kiroween 字族（Expo 自带的 `expo-font`，只在皮肤是 Kiroween 时调用）。
 * 失败（旧构建没打进资源、Web 上没有原生字体模块）只回落到系统字体：
 * 返回 `false`，不抛错、不打日志、不阻断界面。
 */
export async function loadKiroweenFont(): Promise<boolean> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { loadAsync } = require('expo-font') as typeof import('expo-font');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const asset = require('../../assets/fonts/kiroween/Creepster-Regular.ttf') as number;
    await loadAsync({ [KIROWEEN_FONT_FAMILY]: asset });
    return true;
  } catch {
    return false;
  }
}
