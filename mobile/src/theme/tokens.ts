/**
 * 归一（Unifold）安卓设计令牌 —— 白瓷（浅色）/ 墨釉（深色）。
 *
 * **自 M9-PORC 起，安卓外观以 `porcelain` 分支的 `docs/design/porcelain/TOKENS.md`
 * （「白瓷 / 墨釉设计令牌（权威源）」）为准；待 porcelain 合入 main 后仓库根
 * `DESIGN.md` 同步，本注释随之更新。** 本分支的 `DESIGN.md` 仍是旧版纯白/米色方案，
 * 数值冲突时一律以本文件（照抄 TOKENS.md 的 hex）为准。
 *
 * 视觉语言：暖象牙哑光画布 + 带釉厚边白瓷砖 + 暖灰褐柔化投影（严禁冷黑阴影）；
 * 青花深钴蓝 `primary` 只给每个区域唯一的高权重动作（批准 / 发送 / 登录 / 保存），
 * 其余动作用白瓷次级按钮；青花蓝 `accent` 只给未读点、链接、勾选态、光标、焦点环、
 * 选中标签下划线；钧红 / 琥珀 / 龙泉只表达危险 / 提醒 / 正常。
 * 组件里只准引用这里的语义角色，不准散落自造 hex。
 */

/** 最小触控目标（安卓 Material 3：48×48dp）。 */
export const MIN_TOUCH_SIZE = 48;
/** 常规控件圆角（旧引用兼容别名，等于 `radius.control`）。 */
export const RADIUS = 10;
/** 间距网格：4dp。 */
export const SPACING = 4;
/** 按下反馈时长（TOKENS.md `--duration-press`）。 */
export const PRESS_FEEDBACK_MS = 110;
/** 按下反馈缩放（系统「减少动画」开着时不缩放）。 */
export const PRESS_SCALE = 0.985;

/** 4dp 网格上的常用间距。 */
export const space = {
  xs: SPACING,
  sm: SPACING * 2,
  md: SPACING * 3,
  lg: SPACING * 4,
  xl: SPACING * 6,
  xxl: SPACING * 8,
} as const;

/** 圆角令牌（TOKENS.md「圆角令牌」）。 */
export const radius = {
  /** 大瓷板、Dialog、底部面板顶角、写信页信笺。 */
  slab: 18,
  /** 标准瓷卡：账号卡、待批准卡、令牌卡、登录卡。 */
  card: 16,
  /** 信件行与选中的凸起信件瓷砖。 */
  row: 14,
  /** 按钮、输入框、导航槽、菜单项。 */
  control: 10,
  /** 徽章、分类小标签。 */
  sm: 7,
  /** 审批「批准/驳回」胶囊、头像与服务商圆底。 */
  pill: 9999,
} as const;

/** 主题模式：跟随系统，或手动锁定某套调色板。 */
export type ThemeMode = 'system' | 'light' | 'cream' | 'dark';
/** 解析后的调色板名（`system` 会落到 `light` 或 `dark`；`cream` 是白瓷的兼容别名）。 */
export type ResolvedScheme = 'light' | 'dark';

/** 语义角色（颜色），每套调色板都必须给全。 */
export interface ThemeColors {
  /** 画布底（暖象牙哑光 / 温润深炭）。 */
  background: string;
  /** 底部导航栏 / 侧栏底。 */
  sidebar: string;
  /** 静止瓷卡 / 列表栏底面。 */
  surface: string;
  /** 凸起瓷砖：选中信件行、待批准卡、登录卡。 */
  raised: string;
  /** 阅读正文纯实底：邮件正文、审批全文、写信正文。 */
  reading: string;
  /** 非玻璃回退浮层实底。 */
  popover: string;
  /** 悬停/内凹次级块底。 */
  surfaceVariant: string;
  /** 导航/分段槽内凹选中底。 */
  selected: string;
  /** 细分隔线。 */
  outline: string;
  /** 瓷砖可见厚边线。 */
  rim: string;
  /** 输入槽边 / 白瓷次级按钮描边。 */
  inputBorder: string;
  /** 白瓷次级按钮底。 */
  secondaryButton: string;
  /** 瓷砖顶部釉面内高光（inset 用）。 */
  highlight: string;
  /** 瓷砖底部釉厚暗边（inset 用）。 */
  bevel: string;
  /** 暖灰褐投影基色（`r,g,b`，严禁冷纯黑灰）。 */
  shadowRgb: string;
  text: string;
  textMuted: string;
  /** 时间戳 / 占位符 / 辅助计数。 */
  textFaint: string;
  /** 青花深钴蓝：每个区域唯一的高权重动作。 */
  primary: string;
  onPrimary: string;
  primaryPressed: string;
  primaryDisabled: string;
  onPrimaryDisabled: string;
  /** 青花蓝：未读点、链接、勾选态、光标、焦点环。 */
  accent: string;
  onAccent: string;
  accentSoft: string;
  /** 键盘焦点环。 */
  ring: string;
  destructive: string;
  onDestructive: string;
  destructiveSoft: string;
  warning: string;
  warningSoft: string;
  warningDot: string;
  success: string;
  successSoft: string;
  successDot: string;
  /** 半透明磨砂底：只给底部导航栏用（浮层内容区一律用不透明的 `popover`）。 */
  glassBg: string;
  /** 浮层顶部釉面高光外缘：磨砂感只靠这条边 + `float` 投影 + `scrim` 遮罩表达。 */
  glassBorder: string;
  /** 浮层背后的暗色遮罩（浅色暖炭、墨釉纯黑），点一下收起浮层。 */
  scrim: string;
  /** 服务商小图标圆瓷底。 */
  logoTile: string;
  /** 只给品牌 logo 的墨色。 */
  brandInk: string;
}

/** 白瓷（浅色）。 */
export const light: ThemeColors = {
  background: '#F2EFE9',
  sidebar: '#F5F2EC',
  surface: '#FAF8F4',
  raised: '#FEFDFA',
  reading: '#FCFBF8',
  popover: '#FEFDFA',
  surfaceVariant: '#ECE8E0',
  selected: '#E6E1D7',
  outline: '#E5E0D6',
  rim: '#DDD7CB',
  inputBorder: '#CFC8BA',
  secondaryButton: '#F7F4EE',
  highlight: 'rgba(255,255,255,0.94)',
  bevel: 'rgba(192,183,168,0.45)',
  shadowRgb: '88,76,60',
  text: '#1C1A17',
  textMuted: '#57524B',
  textFaint: '#6E685F',
  primary: '#1B3B8B',
  onPrimary: '#FCFBF8',
  primaryPressed: '#152E6E',
  primaryDisabled: '#D8DFEE',
  onPrimaryDisabled: '#5E6B8A',
  accent: '#244CA8',
  onAccent: '#FCFBF8',
  accentSoft: '#E4ECFA',
  ring: '#2E5CE6',
  destructive: '#A63626',
  onDestructive: '#FCFBF8',
  destructiveSoft: '#F8E8E5',
  warning: '#875512',
  warningSoft: '#F7EBD6',
  warningDot: '#D4953A',
  success: '#356647',
  successSoft: '#E5F0E8',
  successDot: '#5D9B73',
  glassBg: 'rgba(250,248,243,0.78)',
  glassBorder: 'rgba(255,255,255,0.75)',
  scrim: 'rgba(28,26,23,0.32)',
  logoTile: '#FEFDFA',
  brandInk: '#2A254E',
};

/** 墨釉（深色）。 */
export const dark: ThemeColors = {
  background: '#141311',
  sidebar: '#171614',
  surface: '#1D1B18',
  raised: '#26231F',
  reading: '#1A1816',
  popover: '#26231F',
  surfaceVariant: '#23201C',
  selected: '#2C2823',
  outline: '#2E2A25',
  rim: '#3A352E',
  inputBorder: '#474139',
  secondaryButton: '#23201C',
  highlight: 'rgba(255,248,236,0.09)',
  bevel: 'rgba(0,0,0,0.55)',
  shadowRgb: '4,3,2',
  text: '#F0ECE4',
  textMuted: '#B0A99E',
  textFaint: '#8C857B',
  primary: '#2B54B8',
  onPrimary: '#FAF8F4',
  primaryPressed: '#214399',
  primaryDisabled: '#232A3B',
  onPrimaryDisabled: '#6E7B99',
  accent: '#82A8FF',
  onAccent: '#141311',
  accentSoft: '#1E2942',
  ring: '#6E9BFF',
  destructive: '#EE8674',
  // 墨釉的钧红是浅釉红，实底反白字只有 2.39:1；危险按钮在深色下改用
  // `destructiveSoft` 底 + `destructive` 字（见 Primitives 的 destructive 分支）。
  onDestructive: '#FAF8F4',
  destructiveSoft: '#331E1A',
  warning: '#E6B566',
  warningSoft: '#2E2414',
  warningDot: '#D9A456',
  success: '#8CC99E',
  successSoft: '#1B2B20',
  successDot: '#6EB082',
  glassBg: 'rgba(29,27,24,0.80)',
  glassBorder: 'rgba(255,248,236,0.12)',
  scrim: 'rgba(0,0,0,0.5)',
  logoTile: '#E4E0D9',
  brandInk: '#8A84C6',
};

/** 两套调色板（`cream` 已并入白瓷，不再是独立调色板）。 */
export const palettes: Record<ResolvedScheme, ThemeColors> = { light, dark };

/** 皮肤标识：`porcelain` 为默认白瓷/墨釉，`kiroween` 为万圣节皮肤（与深浅色正交）。 */
export type ThemeSkin = 'porcelain' | 'kiroween';

/** 皮肤选项（设置页共用）。 */
export const THEME_SKINS: readonly ThemeSkin[] = ['porcelain', 'kiroween'];

/** Kiroween 装饰色（只给手绘插画/氛围组件用，不作正文/控件底色）。 */
export interface KiroweenDecorColors {
  pumpkin: string;
  pumpkinShade: string;
  pumpkinStem: string;
  bat: string;
  ghost: string;
  witch: string;
  moon: string;
}

/** Kiroween 浅色（羊皮纸 + 焦橙 + 女巫紫墨字）。 */
export const kiroweenLight: ThemeColors = {
  background: '#F2EADB', sidebar: '#F5EEE1', surface: '#FAF5EA', raised: '#FFFBF2',
  reading: '#FCF8F0', popover: '#FFFBF2', surfaceVariant: '#ECE2D0', selected: '#E5D8C2',
  outline: '#E2D5BF', rim: '#D6C6AC', inputBorder: '#8E7A5C', secondaryButton: '#F5EEE1',
  highlight: 'rgba(255,252,244,0.92)', bevel: 'rgba(168,146,112,0.45)', shadowRgb: '74,46,30',
  text: '#22122E', textMuted: '#55465B', textFaint: '#67566B',
  primary: '#A8410A', onPrimary: '#FFF8EE', primaryPressed: '#913708',
  primaryDisabled: '#EBDCCB', onPrimaryDisabled: '#6E5B4A',
  accent: '#9A3B07', onAccent: '#FFF8EE', accentSoft: '#EBDDF7', ring: '#C2540F',
  destructive: '#A3202F', onDestructive: '#FFF8EE', destructiveSoft: '#F8E1E3',
  warning: '#6B5600', warningSoft: '#F6EDC8', warningDot: '#C9A21A',
  success: '#2F6B33', successSoft: '#E1F0DF', successDot: '#4E9A54',
  glassBg: 'rgba(250,245,234,0.80)', glassBorder: 'rgba(255,251,242,0.75)',
  scrim: 'rgba(34,18,46,0.32)', logoTile: '#FFFBF2', brandInk: '#4B2770',
};

/** Kiroween 深色（墓园紫黑 + 南瓜橙 + 亮紫白字）。 */
export const kiroweenDark: ThemeColors = {
  background: '#1A0B2E', sidebar: '#1D0E33', surface: '#22123A', raised: '#2C1849',
  reading: '#1E0F35', popover: '#2C1849', surfaceVariant: '#271543', selected: '#342052',
  outline: '#3A2659', rim: '#47306B', inputBorder: '#8A72B3', secondaryButton: '#271543',
  highlight: 'rgba(236,222,255,0.09)', bevel: 'rgba(6,2,14,0.60)', shadowRgb: '6,2,14',
  text: '#F4EEFF', textMuted: '#C9BCE0', textFaint: '#AE9DCB',
  primary: '#FF7518', onPrimary: '#1A0B2E', primaryPressed: '#FF8C3F',
  primaryDisabled: '#3A2659', onPrimaryDisabled: '#AE9DCB',
  accent: '#FF8A33', onAccent: '#1A0B2E', accentSoft: '#4B2770', ring: '#FF9A4D',
  destructive: '#FF7088', onDestructive: '#1A0B2E', destructiveSoft: '#3D1428',
  warning: '#F2D04B', warningSoft: '#35290E', warningDot: '#E8C23A',
  success: '#7FE08E', successSoft: '#12301E', successDot: '#5CC870',
  glassBg: 'rgba(34,18,58,0.82)', glassBorder: 'rgba(236,222,255,0.12)',
  scrim: 'rgba(6,2,14,0.55)', logoTile: '#EDE6F7', brandInk: '#B9A2E8',
};

/** Kiroween 装饰色（浅/深）。 */
export const kiroweenDecor: Record<ResolvedScheme, KiroweenDecorColors> = {
  light: {
    pumpkin: '#DD5A0E', pumpkinShade: '#A8410A', pumpkinStem: '#2F6B33',
    bat: '#311A42', ghost: '#FFFDFA', witch: '#652D8F', moon: '#FADE9E',
  },
  dark: {
    pumpkin: '#FF7518', pumpkinShade: '#CC550B', pumpkinStem: '#3AA951',
    bat: '#825DAC', ghost: '#EDE6F7', witch: '#A256DC', moon: '#FCEEC5',
  },
};

/** 按皮肤与深浅色索引调色板。 */
export const skinPalettes: Record<ThemeSkin, Record<ResolvedScheme, ThemeColors>> = {
  porcelain: palettes,
  kiroween: { light: kiroweenLight, dark: kiroweenDark },
};

/** 根据皮肤与生效深浅色解析调色板。 */
export function resolvePalette(skin: ThemeSkin, scheme: ResolvedScheme): ThemeColors {
  return skinPalettes[skin][scheme];
}

/** 主题模式选项（设置页与预览页共用）：跟随系统 / 白瓷 / 墨釉。 */
export const THEME_MODES: readonly ThemeMode[] = ['system', 'light', 'dark'];

/** 把主题模式与系统深浅色合成为生效调色板：`system` 跟随系统，`cream` 解析成白瓷。 */
export function resolveScheme(mode: ThemeMode, system: 'light' | 'dark' | null | undefined): ResolvedScheme {
  if (mode === 'cream') return 'light';
  if (mode === 'system') return system === 'dark' ? 'dark' : 'light';
  return mode;
}

/** 瓷砖阴影的用途。 */
export type ShadowKind = 'tile' | 'raised' | 'float' | 'cobalt' | 'porcelainBtn';

/** 一套主题的五种阴影（`boxShadow` 字符串，含 inset 釉面）。 */
export type ThemeShadows = Record<ShadowKind, string>;

/**
 * 阴影令牌（TOKENS.md「阴影令牌」）：多层 inset 表达白瓷釉面顶光与底沿瓷厚，
 * 外加带偏移的暖灰褐柔化落影；严禁冷黑无偏移光晕。RN 新架构直接吃 `boxShadow`，
 * 旧架构/测试环境由 `porcelainShadow()` 退到 1dp 瓷边 + 暖色 elevation。
 */
export const shadows: Record<ResolvedScheme, ThemeShadows> = {
  light: {
    tile: 'inset 0 1px 0 0 rgba(255,255,255,0.92), inset 0 -1px 0 0 rgba(196,188,174,0.38), inset 0 0 0 1px rgba(221,215,203,0.85), 0 2px 6px -1px rgba(88,76,60,0.06)',
    raised: 'inset 0 1.5px 0 0 rgba(255,255,255,0.98), inset 0 -2px 0 0 rgba(192,183,168,0.52), inset 0 0 0 1px rgba(214,207,194,0.92), 0 10px 24px -6px rgba(88,76,60,0.16)',
    float: 'inset 0 1px 0 0 rgba(255,255,255,0.82), 0 18px 42px -10px rgba(88,76,60,0.22)',
    cobalt: 'inset 0 1.5px 1px 0 rgba(255,255,255,0.36), inset 0 -1.5px 0 0 rgba(12,28,74,0.55), 0 4px 10px -2px rgba(27,59,139,0.32)',
    porcelainBtn: 'inset 0 1px 0 0 rgba(255,255,255,0.95), inset 0 -1px 0 0 rgba(196,188,174,0.35), 0 1px 2px 0 rgba(88,76,60,0.06)',
  },
  dark: {
    tile: 'inset 0 1px 0 0 rgba(255,248,236,0.08), inset 0 -1px 0 0 rgba(0,0,0,0.50), inset 0 0 0 1px rgba(58,53,46,0.90), 0 3px 8px -2px rgba(4,3,2,0.45)',
    raised: 'inset 0 1.5px 0 0 rgba(255,248,236,0.13), inset 0 -2px 0 0 rgba(0,0,0,0.65), inset 0 0 0 1px rgba(74,68,59,0.95), 0 12px 28px -6px rgba(4,3,2,0.68)',
    float: 'inset 0 1px 0 0 rgba(255,248,236,0.12), 0 20px 48px -10px rgba(0,0,0,0.72)',
    cobalt: 'inset 0 1.5px 1px 0 rgba(255,255,255,0.28), inset 0 -1.5px 0 0 rgba(10,22,58,0.65), 0 5px 14px -2px rgba(16,36,92,0.55)',
    porcelainBtn: 'inset 0 1px 0 0 rgba(255,248,236,0.08), inset 0 -1px 0 0 rgba(0,0,0,0.45), 0 1px 2px 0 rgba(0,0,0,0.35)',
  },
};
