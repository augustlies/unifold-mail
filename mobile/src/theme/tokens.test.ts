import {
  dark, light, MIN_TOUCH_SIZE, PRESS_FEEDBACK_MS, PRESS_SCALE, RADIUS, SPACING,
  palettes, radius, resolveScheme, shadows, space, type ThemeColors,
} from './tokens';

// 期望值逐项抄自 porcelain 分支 docs/design/porcelain/TOKENS.md（白瓷 / 墨釉权威源），
// 也就是 M9-PORC 卡里的颜色令牌表；本分支的仓库根 DESIGN.md 仍是旧版，不作准。
const PORCELAIN: ThemeColors = {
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

const INK_GLAZE: ThemeColors = {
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

/** 相对亮度（WCAG 2.1）。 */
function luminance(hex: string): number {
  const channel = (offset: number) => {
    const value = parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

/** 两色对比度（1–21）。 */
function contrast(foreground: string, background: string): number {
  const a = luminance(foreground);
  const b = luminance(background);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

/** 卡片点名要求 ≥4.5:1 的组合（前景角色 / 背景角色）。 */
const REQUIRED_PAIRS: [keyof ThemeColors, keyof ThemeColors][] = [
  ['text', 'reading'],
  ['text', 'surface'],
  ['textMuted', 'surface'],
  ['textFaint', 'surface'],
  ['textFaint', 'background'],
  ['onPrimary', 'primary'],
  ['accent', 'reading'],
  ['destructive', 'destructiveSoft'],
  ['warning', 'warningSoft'],
  ['success', 'successSoft'],
];

describe('归一安卓设计令牌：白瓷 / 墨釉', () => {
  it('两套调色板的每个角色都与 TOKENS.md 表一致', () => {
    expect(light).toEqual(PORCELAIN);
    expect(dark).toEqual(INK_GLAZE);
  });

  it('只剩白瓷与墨釉两套调色板，cream 不再是独立调色板', () => {
    expect(Object.keys(palettes).sort()).toEqual(['dark', 'light']);
    expect(palettes.light).toBe(light);
    expect(palettes.dark).toBe(dark);
  });

  it('六位 hex 角色都是大写 6 位；釉面/磨砂角色是 rgba', () => {
    for (const palette of [PORCELAIN, INK_GLAZE]) {
      expect(Object.keys(palette).sort()).toEqual(Object.keys(PORCELAIN).sort());
      for (const [role, value] of Object.entries(palette)) {
        if (role === 'highlight' || role === 'bevel' || role === 'glassBg' || role === 'glassBorder' || role === 'scrim' || role === 'shadowRgb') {
          expect(value).toMatch(/^(rgba\(\d+,\d+,\d+,0?\.\d+\)|\d+,\d+,\d+)$/);
        } else {
          expect(value).toMatch(/^#[0-9A-F]{6}$/);
        }
      }
    }
  });

  it('圆角令牌：slab 18 / card 16 / row 14 / control 10 / sm 7 / pill 9999，RADIUS 兼容值为 10', () => {
    expect(radius).toEqual({ slab: 18, card: 16, row: 14, control: 10, sm: 7, pill: 9999 });
    expect(RADIUS).toBe(10);
    expect(MIN_TOUCH_SIZE).toBe(48);
    expect(SPACING).toBe(4);
    expect(space).toEqual({ xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 });
  });

  it('按下反馈 110ms 缩到 0.985', () => {
    expect(PRESS_FEEDBACK_MS).toBe(110);
    expect(PRESS_SCALE).toBeCloseTo(0.985, 3);
  });

  it('system 跟随系统，cream 兼容别名解析成白瓷', () => {
    expect(resolveScheme('system', 'dark')).toBe('dark');
    expect(resolveScheme('system', 'light')).toBe('light');
    expect(resolveScheme('system', null)).toBe('light');
    expect(resolveScheme('system', undefined)).toBe('light');
    expect(resolveScheme('cream', 'dark')).toBe('light');
    expect(resolveScheme('cream', 'light')).toBe('light');
    expect(resolveScheme('light', 'dark')).toBe('light');
    expect(resolveScheme('dark', 'light')).toBe('dark');
  });

  it('浮层遮罩：白瓷是暖炭 0.32、墨釉是纯黑 0.5，磨砂底只留给底部导航栏', () => {
    expect(light.scrim).toBe('rgba(28,26,23,0.32)');
    expect(dark.scrim).toBe('rgba(0,0,0,0.5)');
    // 浮层内容区用不透明 popover 实底，半透明 glassBg 不许再当面板底。
    expect(light.popover).not.toMatch(/rgba/);
    expect(dark.popover).not.toMatch(/rgba/);
  });

  it('关键文字组合对比度全部 ≥4.5:1', () => {
    for (const [fg, bg] of REQUIRED_PAIRS) {
      const pair = `${fg}/${bg}`;
      expect({ pair, light: contrast(light[fg], light[bg]) >= 4.5 }).toEqual({ pair, light: true });
      expect({ pair, dark: contrast(dark[fg], dark[bg]) >= 4.5 }).toEqual({ pair, dark: true });
    }
  });

  it('阴影令牌五种齐全，浅色投影是暖灰褐、绝不用冷黑', () => {
    for (const scheme of ['light', 'dark'] as const) {
      expect(Object.keys(shadows[scheme]).sort()).toEqual(['cobalt', 'float', 'porcelainBtn', 'raised', 'tile']);
      for (const value of Object.values(shadows[scheme])) {
        expect(value).toContain('inset');
        expect(value).toContain('rgba(');
      }
      // 白瓷的落影基色是暖灰褐 88,76,60，不许出现冷黑阴影。
      if (scheme === 'light') expect(shadows.light.tile).not.toContain('rgba(0,0,0');
    }
    expect(shadows.light.raised).toContain('rgba(88,76,60');
    expect(shadows.dark.raised).toContain('rgba(4,3,2');
  });
});
