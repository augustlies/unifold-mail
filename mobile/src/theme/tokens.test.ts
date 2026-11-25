import {
  dark, light, MIN_TOUCH_SIZE, PRESS_FEEDBACK_MS, PRESS_SCALE, RADIUS, SPACING,
  palettes, radius, resolveScheme, shadows, space, type ThemeColors,
} from './tokens';

// 期望值依据 DESIGN.md 与 docs/design/web/TOKENS.md 的移动端色值。
const PORCELAIN: ThemeColors = {
  background: '#FFFFFF', sidebar: '#FFFFFF', surface: '#FFFFFF', raised: '#FFFFFF', reading: '#FFFFFF', popover: '#FFFFFF',
  surfaceVariant: '#F5F5F5', selected: '#EBE6DF', outline: '#E8E4DE', rim: '#E8E4DE', inputBorder: '#D9D4CC', secondaryButton: '#FFFFFF',
  highlight: 'rgba(255,255,255,0.01)', bevel: 'rgba(0,0,0,0.01)', shadowRgb: '0,0,0', text: '#1A1816', textMuted: '#5C5854', textFaint: '#8A8580',
  primary: '#1A1816', onPrimary: '#FFFFFF', primaryPressed: '#33302D', primaryDisabled: '#E8E4DE', onPrimaryDisabled: '#8A8580',
  accent: '#2E2963', onAccent: '#FFFFFF', accentSoft: '#ECEAF3', ring: '#2E2963', destructive: '#A8432A', onDestructive: '#FFFFFF',
  destructiveSoft: '#F6E7E1', warning: '#8A5A12', warningSoft: '#F7ECD9', warningDot: '#D9A456', success: '#4F6B4C',
  successSoft: '#E9EFE6', successDot: '#8FAA88', glassBg: '#FFFFFF', glassBorder: '#E8E4DE', scrim: 'rgba(26,24,22,0.32)', logoTile: '#FFFFFF',
  brandInk: '#2A254E',
};

const INK_GLAZE: ThemeColors = {
  background: '#121110', sidebar: '#121110', surface: '#181716', raised: '#181716', reading: '#181716', popover: '#181716',
  surfaceVariant: '#1E1C1B', selected: '#2C2A28', outline: '#2C2A28', rim: '#2C2A28', inputBorder: '#3C3936', secondaryButton: '#181716',
  highlight: 'rgba(255,255,255,0.01)', bevel: 'rgba(0,0,0,0.01)', shadowRgb: '0,0,0', text: '#EDEDED', textMuted: '#A39E98', textFaint: '#7A7570',
  primary: '#EDEDED', onPrimary: '#121110', primaryPressed: '#D2D2D2', primaryDisabled: '#2C2A28', onPrimaryDisabled: '#7A7570',
  accent: '#A9A3E0', onAccent: '#121110', accentSoft: '#24213A', ring: '#A9A3E0', destructive: '#E58C6F', onDestructive: '#121110',
  destructiveSoft: '#33201A', warning: '#E2B36C', warningSoft: '#2E2414', warningDot: '#D9A456', success: '#9DB894',
  successSoft: '#1F2A1E', successDot: '#8FAA88', glassBg: '#181716', glassBorder: '#2C2A28',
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

  it('颜色角色为大写六位 hex，透明遮罩为 rgba', () => {
    for (const palette of [PORCELAIN, INK_GLAZE]) {
      expect(Object.keys(palette).sort()).toEqual(Object.keys(PORCELAIN).sort());
      for (const [role, value] of Object.entries(palette)) {
        if (role === 'highlight' || role === 'bevel' || role === 'scrim' || role === 'shadowRgb') {
          expect(value).toMatch(/^(rgba\(\d+,\d+,\d+,0?\.\d+\)|\d+,\d+,\d+)$/);
        } else {
          expect(value).toMatch(/^#[0-9A-F]{6}$/);
        }
      }
    }
  });

  it('圆角令牌使用紧凑 6dp 控件尺度', () => {
    expect(radius).toEqual({ slab: 6, card: 6, row: 6, control: 6, sm: 6, pill: 9999 });
    expect(RADIUS).toBe(6);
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

  it('浮层使用不透明表面与遮罩', () => {
    expect(light.scrim).toBe('rgba(26,24,22,0.32)');
    expect(dark.scrim).toBe('rgba(0,0,0,0.5)');
    // 浮层内容区用不透明 popover 实底，半透明 glassBg 不许再当面板底。
    expect(light.popover).not.toMatch(/rgba/);
    expect(dark.popover).not.toMatch(/rgba/);
  });

  it('正文、次要文字与语义色对比度全部 ≥4.5:1', () => {
    for (const [fg, bg] of REQUIRED_PAIRS) {
      const pair = `${fg}/${bg}`;
      expect({ pair, light: contrast(light[fg], light[bg]) >= 4.5 }).toEqual({ pair, light: true });
      expect({ pair, dark: contrast(dark[fg], dark[bg]) >= 4.5 }).toEqual({ pair, dark: true });
    }
  });

  it('装饰阴影全部关闭，层级由表面与边线表达', () => {
    for (const scheme of ['light', 'dark'] as const) {
      expect(Object.keys(shadows[scheme]).sort()).toEqual(['cobalt', 'float', 'porcelainBtn', 'raised', 'tile']);
      expect(Object.values(shadows[scheme])).toEqual(['none', 'none', 'none', 'none', 'none']);
    }
  });
});
