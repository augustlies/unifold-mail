/**
 * 归一（Unifold）安卓 Material 3 字阶。
 *
 * 字号一律按 `sp` 交给 React Native（不设 `allowFontScaling: false`），
 * 随系统字体缩放；行高：正文 1.5、标题 1.3、标签 1.4（DESIGN.md）。
 * 字族只写系统字体名，仓库不打包字体：标题用衬线（DESIGN.md 的
 * `font-serif`），正文/按钮用无衬线，邮箱地址、令牌与代码用等宽。
 */
import type { TextStyle } from 'react-native';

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
