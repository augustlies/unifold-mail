/**
 * 验证码提取回归（M9-FX5）：修掉「没有关键词也把全文第一个 4–8 位数字当验证码」的误判。
 *
 * 正例覆盖中英文关键词前后取码、主题与正文分开判定；负例覆盖订单/金额/快递/日期/电话/
 * 会议号/PR/年份/版本/小数/千分位/邮编/尾号/学号/URL/邮箱/重复与顺序数字，以及「数字离
 * 关键词太远」。断言只比较提取结果，不打印邮件正文（AGENTS.md 铁律 6）。
 */
import { extractOtpCode, isPlausibleOtpCode } from './otpCode';

describe('extractOtpCode：中英文真验证码', () => {
  it.each([
    ['您的验证码是 482913，5 分钟内有效。', '', '482913'],
    ['验证码：739104', '', '739104'],
    ['验证码：A7K9Q2', '', 'A7K9Q2'],
    ['验证码：ABCD12', '', 'ABCD12'],
    ['Your verification code is X9B2M4K1.', '', 'X9B2M4K1'],
    ['482913 是本次登录验证码', '', '482913'],
    ['安全码 8392，请勿告诉他人', '', '8392'],
    ['Your verification code is 20481536.', '', '20481536'],
    ['Use passcode 7710 to sign in.', '', '7710'],
    ['OTP: 638201', '', '638201'],
    ['Login code 668842', '', '668842'],
    ['4821 有效，请在 10 分钟内输入', '登录验证码', '4821'],
    ['验证码 482913，订单金额 ¥1200 已扣款', '', '482913'],
  ])('从「%s」（主题「%s」）取出 %s', (text, subject, expected) => {
    expect(extractOtpCode(text, subject)).toBe(expected);
  });
});

describe('extractOtpCode：无关键词一律不出码', () => {
  it.each([
    ['订单 482913 已发货，金额 1288 元，电话 13800138000'],
    ['2026 年 5 月 12 日 09:30 发货，订单号 902144'],
    ['发票号 771234，合计 5200 元整'],
    ['这封信没有数字'],
    [''],
  ])('「%s」返回 null', (text) => {
    expect(extractOtpCode(text)).toBeNull();
  });
});

describe('extractOtpCode：金额与单位', () => {
  it.each([
    ['验证码已发送，订单金额 ¥4821'],
    ['验证码已发送，商品 1288 元'],
    ['验证码已发送，运费 $19.90'],
    ['验证码已发送，折扣 30%'],
    ['验证码已发送，余额 12.3456'],
    ['验证码已发送，金额 12,3456 元'],
  ])('「%s」返回 null', (text) => {
    expect(extractOtpCode(text)).toBeNull();
  });
});

describe('extractOtpCode：订单号与业务编号', () => {
  it.each([
    ['验证码已发送，订单号 482913'],
    ['验证码已发送，快递单号 771234 已揽收'],
    ['验证码已发送，会议号 883921'],
    ['验证码已发送，会议 4821 改到下午'],
    ['验证码已发送。PR #4821 merged'],
    ['验证码已发送，版本号 4821'],
    ['验证码已发送，银行卡尾号 4821'],
    ['验证码已发送，学号 20261337'],
    ['验证码已发送，工号 884812'],
    ['验证码已发送，邮编 200120'],
    ['验证码已发送，时间 18:42'],
  ])('「%s」返回 null', (text) => {
    expect(extractOtpCode(text)).toBeNull();
  });
});

describe('extractOtpCode：日期、年份与电话', () => {
  it.each([
    ['验证码已于 2026-05-01 过期'],
    ['验证码有效期至 2026 年'],
    ['验证码 20260501 已过期'],
    ['验证码问题请拨 4008208820'],
    ['客服电话 13800138000，验证码稍后发送'],
    ['验证码已发送到 2026-05-01 10:20 的会话'],
  ])('「%s」返回 null', (text) => {
    expect(extractOtpCode(text)).toBeNull();
  });
});

describe('extractOtpCode：URL、邮箱与占位数字', () => {
  it.each([
    ['验证码已发送 https://example.com/order/482913'],
    ['验证码已发送，联系 482913@example.com'],
    ['验证码已发送，参考订单号 X9B2M4'],
    ['验证码已发送 https://example.com/X9B2M4'],
    ['验证码已发送 000000'],
    ['验证码已发送 111111'],
    ['验证码已发送 123456'],
    ['验证码已发送 87654321'],
  ])('「%s」返回 null', (text) => {
    expect(extractOtpCode(text)).toBeNull();
  });
});

describe('extractOtpCode：数字离关键词太远', () => {
  it('关键词后 60 字以外的订单号不取', () => {
    const text = `验证码已发送，请在 5 分钟内输入。${'x'.repeat(80)}订单号 482913`;
    expect(extractOtpCode(text)).toBeNull();
  });

  it('关键词前 20 字以外的编号不取', () => {
    const text = `订单号 902144${' '.repeat(30)}验证码稍后发送`;
    expect(extractOtpCode(text)).toBeNull();
  });

  it('关键词在主题、正文里的远距离数字同样不取', () => {
    expect(extractOtpCode(`${'x'.repeat(80)}订单号 482913`, '登录验证码')).toBeNull();
  });
});

describe('isPlausibleOtpCode：服务端返回值的形状复核', () => {
  it.each(['482913', '739104', '8392', '20481536', 'A7K9Q2', 'X9B2M4K1', 'ABCD12', '48a913', ' 4821 '])('%s 通过', (code) => {
    expect(isPlausibleOtpCode(code)).toBe(true);
  });

  it.each(['', '123', '123456789', '000000', '123456', '87654321', 'ABCDEF', 'A1B2', 'abc123', '123456px'])('%s 不过', (code) => {
    expect(isPlausibleOtpCode(code)).toBe(false);
  });
});
