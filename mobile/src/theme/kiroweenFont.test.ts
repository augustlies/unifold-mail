jest.mock('expo-font', () => ({ __esModule: true, loadAsync: jest.fn() }));

import { loadAsync } from 'expo-font';
import type { TextStyle } from 'react-native';

import {
  KIROWEEN_FONT_FAMILY,
  KIROWEEN_LINE_HEIGHT,
  kiroweenHeadingFont,
  kiroweenHeadingStyle,
  loadKiroweenFont,
  needsSystemFont,
  typeScale,
} from './typography';

const mockLoadAsync = loadAsync as jest.MockedFunction<typeof loadAsync>;

const heading: TextStyle = typeScale.headlineSmall;

beforeEach(() => {
  jest.clearAllMocks();
});

describe('needsSystemFont', () => {
  it.each(['Mailbox', 'Inbox', 'Approvals', 'Kiroween', 'Café'])('keeps latin heading %s on Creepster', (text) => {
    expect(needsSystemFont(text)).toBe(false);
  });

  it.each([
    ['收件箱', '中文'],
    ['受信トレイ', '日文'],
    ['받은편지함', '韩文'],
    ['ＵＮＩＦＯＬＤ', '全角字母'],
    ['Inbox 收件箱', '中英混排'],
    ['Inbox · Approvals', '中点'],
    ['Inbox — Unifold', '破折号'],
    ['“Inbox”', '弯引号'],
    ['📬 Inbox', 'emoji'],
  ])('sends %s (%s) back to the system font', (text) => {
    expect(needsSystemFont(text)).toBe(true);
  });
});

describe('kiroweenHeadingFont', () => {
  it('never touches porcelain, even when the font is loaded', () => {
    expect(kiroweenHeadingFont('Inbox', { skin: 'porcelain', fontLoaded: true })).toBeUndefined();
    expect(kiroweenHeadingFont('Inbox', { skin: undefined, fontLoaded: true })).toBeUndefined();
  });

  it('waits for the font instead of requesting a family that is not loaded yet', () => {
    expect(kiroweenHeadingFont('Inbox', { skin: 'kiroween', fontLoaded: false })).toBeUndefined();
    expect(kiroweenHeadingFont('Inbox', { skin: 'kiroween' })).toBeUndefined();
  });

  it('uses Creepster for latin headings under the Kiroween skin', () => {
    expect(kiroweenHeadingFont('Kiroween', { skin: 'kiroween', fontLoaded: true })).toBe(KIROWEEN_FONT_FAMILY);
    expect(kiroweenHeadingFont('  Inbox  ', { skin: 'kiroween', fontLoaded: true })).toBe(KIROWEEN_FONT_FAMILY);
  });

  it('keeps CJK and mixed headings on the system font (no tofu boxes)', () => {
    for (const text of ['收件箱', '受信トレイ', '받은편지함', 'Inbox 收件箱', 'ＩＮＢＯＸ']) {
      expect(kiroweenHeadingFont(text, { skin: 'kiroween', fontLoaded: true })).toBeUndefined();
    }
  });

  it('ignores empty headings', () => {
    for (const text of ['', '   ', null, undefined]) {
      expect(kiroweenHeadingFont(text, { skin: 'kiroween', fontLoaded: true })).toBeUndefined();
    }
  });
});

describe('kiroweenHeadingStyle', () => {
  it('returns the very same style object for porcelain and for CJK headings', () => {
    expect(kiroweenHeadingStyle(heading, 'Inbox', { skin: 'porcelain', fontLoaded: true })).toBe(heading);
    expect(kiroweenHeadingStyle(heading, '收件箱', { skin: 'kiroween', fontLoaded: true })).toBe(heading);
    expect(kiroweenHeadingStyle(heading, 'Inbox', { skin: 'kiroween', fontLoaded: false })).toBe(heading);
  });

  it('swaps only the family and relaxes the line height for latin headings', () => {
    const styled = kiroweenHeadingStyle(heading, 'Inbox', { skin: 'kiroween', fontLoaded: true });
    expect(styled).not.toBe(heading);
    expect(styled.fontFamily).toBe(KIROWEEN_FONT_FAMILY);
    expect(styled.lineHeight).toBe(Math.round(heading.fontSize! * KIROWEEN_LINE_HEIGHT));
    expect(styled.fontSize).toBe(heading.fontSize);
    expect(styled.fontWeight).toBe(heading.fontWeight);
    expect(styled.letterSpacing).toBe(heading.letterSpacing);
    // 字号仍是随系统缩放的 sp：不能出现锁死字体缩放的开关。
    expect('allowFontScaling' in styled).toBe(false);
    expect(KIROWEEN_LINE_HEIGHT).toBeGreaterThan(1.3);
  });
});

describe('loadKiroweenFont', () => {
  it('registers the bundled font under the family name', async () => {
    mockLoadAsync.mockResolvedValueOnce(undefined);
    await expect(loadKiroweenFont()).resolves.toBe(true);
    expect(mockLoadAsync).toHaveBeenCalledTimes(1);
    expect(mockLoadAsync).toHaveBeenCalledWith({ [KIROWEEN_FONT_FAMILY]: expect.any(Number) });
  });

  it('fails softly when the native loader rejects (old build without the asset)', async () => {
    mockLoadAsync.mockRejectedValueOnce(new Error('font asset missing'));
    await expect(loadKiroweenFont()).resolves.toBe(false);
  });

  it('fails softly when expo-font itself cannot be required', async () => {
    jest.resetModules();
    jest.doMock('expo-font', () => {
      throw new Error('expo-font unavailable');
    });
    const isolated = require('./typography') as typeof import('./typography');
    await expect(isolated.loadKiroweenFont()).resolves.toBe(false);
    jest.dontMock('expo-font');
    jest.resetModules();
  });
});
