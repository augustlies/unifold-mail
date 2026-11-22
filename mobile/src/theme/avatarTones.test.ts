import { avatarInitial, avatarTones, resolveAvatarTone } from './avatarTones';

function luminance(hex: string): number {
  const channel = (offset: number) => {
    const value = parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}
describe('矿物头像色板', () => {
  for (const skin of ['porcelain', 'kiroween'] as const) {
    for (const scheme of ['light', 'dark'] as const) {
      avatarTones[skin][scheme].forEach(({ bg, fg }, index) => {
        it(`${skin}/${scheme}/${index} 对比度 ≥4.5:1`, () => {
          const a = luminance(bg); const b = luminance(fg);
          expect((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)).toBeGreaterThanOrEqual(4.5);
        });
      });
    }
  }
  it('哈希稳定、大小写与首尾空格统一、空串兜底', () => {
    expect(resolveAvatarTone(' Ada@example.test ')).toBe(resolveAvatarTone('ada@example.test'));
    expect(resolveAvatarTone('')).toBe(avatarTones.porcelain.light[0]);
    for (const seed of ['林', 'Ada', '👋', '', 'a'.repeat(1000)]) {
      expect(avatarTones.kiroween.dark).toContain(resolveAvatarTone(seed, 'kiroween', 'dark'));
      expect(resolveAvatarTone(seed)).toBe(resolveAvatarTone(seed));
    }
  });
  it('提取中文、拉丁字母与 Unicode 首字符', () => {
    expect(avatarInitial(' 林工')).toBe('林');
    expect(avatarInitial('ada@example.test')).toBe('A');
    expect(avatarInitial('👋 hi')).toBe('👋');
    expect(avatarInitial(' ')).toBe('?');
  });
});
