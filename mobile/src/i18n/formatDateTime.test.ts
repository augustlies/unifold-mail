import { formatDateTime } from './formatDateTime';
import { setMobileLocale } from './mobileI18n';

/** 固定时钟：2026-11-17 11:38 本地时间。 */
const AT = new Date(2026, 10, 17, 11, 38, 5).getTime();
/** 「今年」基准：与 AT 同年。 */
const SAME_YEAR = new Date(2026, 2, 1).getTime();
/** 「去年」基准：AT 的年份要显示出来。 */
const OTHER_YEAR = new Date(2027, 2, 1).getTime();

describe('formatDateTime', () => {
  afterEach(() => setMobileLocale('zh-CN'));

  it('中文同年省略年份，24 小时制补零', () => {
    setMobileLocale('zh-CN');
    expect(formatDateTime(AT, { now: SAME_YEAR })).toBe('11/17 11:38');
  });

  it('中文跨年带年份', () => {
    setMobileLocale('zh-CN');
    expect(formatDateTime(AT, { now: OTHER_YEAR })).toBe('2026/11/17 11:38');
  });

  it('中文个位数月日与小时补零', () => {
    setMobileLocale('zh-CN');
    const early = new Date(2026, 0, 5, 8, 4).getTime();
    expect(formatDateTime(early, { now: SAME_YEAR })).toBe('01/05 08:04');
  });

  it('英文按 en-US：月/日 + 12 小时制 + AM/PM', () => {
    setMobileLocale('en-US');
    expect(formatDateTime(AT, { now: SAME_YEAR })).toBe('11/17, 11:38 AM');
    expect(formatDateTime(AT, { now: OTHER_YEAR })).toBe('11/17/2026, 11:38 AM');
  });

  it('英文 0 点与 12 点都显示 12', () => {
    setMobileLocale('en-US');
    const midnight = new Date(2026, 10, 17, 0, 5).getTime();
    const noon = new Date(2026, 10, 17, 12, 5).getTime();
    expect(formatDateTime(midnight, { now: SAME_YEAR })).toBe('11/17, 12:05 AM');
    expect(formatDateTime(noon, { now: SAME_YEAR })).toBe('11/17, 12:05 PM');
  });

  it('用设备本地时区，不额外换算', () => {
    setMobileLocale('zh-CN');
    const local = new Date(2026, 10, 17, 23, 59).getTime();
    expect(formatDateTime(local, { now: SAME_YEAR })).toBe('11/17 23:59');
  });

  it('0 与非法值返回空串，交给调用方换成自己的文案', () => {
    expect(formatDateTime(0)).toBe('');
    expect(formatDateTime(-1)).toBe('');
    expect(formatDateTime(Number.NaN)).toBe('');
  });
});
