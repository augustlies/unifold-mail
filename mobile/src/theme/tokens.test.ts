import { cream, dark, light, MIN_TOUCH_SIZE, RADIUS, SPACING, palettes, resolveScheme, space } from './tokens';

// 期望值逐项抄自仓库根 DESIGN.md 的 hex 列（浅色 / 深色），米色取 DESIGN.md
// 说的「可选米色」——网页 `.theme-cream` 的 --bg / --surface / --hover。
const DESIGN_LIGHT = {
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

const DESIGN_DARK = {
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

const DESIGN_CREAM = {
  ...DESIGN_LIGHT,
  background: '#F6F4F0',
  surface: '#FFFCF8',
  surfaceVariant: '#F3F0EB',
  onPrimary: '#FFFCF8',
  onAccent: '#FFFCF8',
  onDestructive: '#FFFCF8',
};

describe('归一安卓设计令牌', () => {
  it('浅色与深色的每个 hex 与 DESIGN.md 完全一致', () => {
    expect(light).toEqual(DESIGN_LIGHT);
    expect(dark).toEqual(DESIGN_DARK);
  });

  it('米色主题取网页 .theme-cream 的暖米白底', () => {
    expect(cream).toEqual(DESIGN_CREAM);
  });

  it('三套调色板角色齐全且都是 6 位 hex，没有自造色值', () => {
    for (const palette of Object.values(palettes)) {
      expect(Object.keys(palette).sort()).toEqual(Object.keys(DESIGN_LIGHT).sort());
      for (const value of Object.values(palette)) {
        expect(value).toMatch(/^#[0-9A-F]{6}$/);
      }
    }
  });

  it('圆角 6、触控 48dp、间距 4dp 网格', () => {
    expect(RADIUS).toBe(6);
    expect(MIN_TOUCH_SIZE).toBe(48);
    expect(SPACING).toBe(4);
    expect(space).toEqual({ xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 });
  });

  it('system 跟随系统，其余模式锁定', () => {
    expect(resolveScheme('system', 'dark')).toBe('dark');
    expect(resolveScheme('system', 'light')).toBe('light');
    expect(resolveScheme('system', null)).toBe('light');
    expect(resolveScheme('system', undefined)).toBe('light');
    expect(resolveScheme('cream', 'dark')).toBe('cream');
    expect(resolveScheme('light', 'dark')).toBe('light');
    expect(resolveScheme('dark', 'light')).toBe('dark');
  });
});
