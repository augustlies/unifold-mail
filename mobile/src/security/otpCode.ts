/**
 * 归一（Unifold）安卓验证码（OTP）严格提取（M9-FX5）。
 *
 * 旧实现（M9-T07b）即使没命中关键词也会退回「全文第一个 4–8 位数字」，于是订单号、金额、
 * 日期、电话、会议号都会被当成验证码用在读信页的大字卡片里。现在必须同时满足三条才出码：
 * 1. 主题或正文命中中英文验证码关键词（验证码 / 校验码 / 动态码 / 安全码 / verification code /
 *    security code / login code / passcode / OTP …），**没有关键词一律返回 null**；
 * 2. 候选是独立的 4–8 位数字（前后不接数字/拉丁字母），且落在关键词后 60 字或前 20 字内；
 * 3. 候选上下文不是金额/百分比/小数/千分位、日期/时间/年份、电话、订单/单号/编号/工号/学号/尾号/
 *    邮编/快递/会议/PR/版本号，也不是 URL 或邮箱片段、纯重复数字或 6 位以上顺序数字。
 *
 * 判断故意偏保守：宁可让用户长按正文手动复制，也不把非验证码数字大号展示出来。纯函数，
 * 不联网、不写日志、不进测试输出（AGENTS.md 铁律 6）。
 */
/** 扫描上限：与读信页纯文本兜底的量级一致，够覆盖整封邮件又不拖慢列表。 */
const MAX_SCAN_CHARS = 20_000;
/** 关键词后 60 字内优先取码；关键词前 20 字内作次选（与后端 otpcode.Extract 同一窗口）。 */
const AFTER_WINDOW = 60;
const BEFORE_WINDOW = 20;
/** 中英文验证码关键词；`g` 供 `matchAll` 逐个扫描，`i` 让英文大小写都算。 */
const OTP_KEYWORDS = /(验证码|校验码|动态码|确认码|安全码|激活码|登录码|认证码|动态密码|一次性密码|verification code|confirmation code|security code|access code|login code|sign[- ]?in code|your code|code\s*(?:is|:)|one[- ]?time (?:code|password|passcode)|passcode|otp|2fa)/gi;
const CANDIDATES = /[A-Za-z0-9]{4,8}/g;
const DIGIT = /[0-9]/;
const LATIN_ALNUM = /[A-Za-z0-9]/;
const URL_TOKEN_CHARS = /[A-Za-z0-9@._~:/?#%&=+-]/;
/** 4 位年份（紧贴关键词时可能是真码，另判）与 8 位紧凑日期（20260501）单看就不像验证码。 */
const YEAR_4 = /^(?:19|20)\d{2}$/;
const DATE_8 = /^(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])$/;
const REPEATED = /^(\d)\1+$/;
/** 数字前面紧贴这些中文标签时一律不算验证码（订单、编号、金额、日期、电话等上下文）。 */
const CJK_LABELS = /(订单号?|单号|编号|工号|学号|尾号|邮编|快递|运单|物流|会议号?|会议室|版本号?|序号|卡号|账号|账户|发票|金额|合计|总计|小计|价格|电话|手机|热线|传真|分机|座位|房号|楼层|日期|时间|年份|流水号|交易号|券码|兑换码)$/;
/** 英文标签同理，按词尾匹配（`order #1234`、`PR 4821`、`version 2.10`）。 */
const LATIN_LABELS = /(order|invoice|ticket|ref|reference|tracking|version|build|meeting|room|zip|postal|tel|phone|mobile|fax|ext|pr|no|item|sku|case|id)$/i;
const CURRENCY = /[¥$￥€£]/;
/** 数字后紧跟的单位/百分号说明它是金额、百分比或尺寸，不是验证码。 */
const UNIT_AFTER = /^\s*(?:元|美元|人民币|万元|亿|%|usd|cny|rmb|eur|gbp|px|kb|mb|gb|ms|cents?|dollars?|euros?)(?![a-z])/i;

/** Mixed alphanumeric OTPs must contain both letters and digits, and no run of 3 lowercase letters. */
function isValidAlnumMix(code: string): boolean {
  return /^[A-Za-z0-9]{6,8}$/.test(code)
    && /[A-Za-z]/.test(code)
    && /\d/.test(code)
    && !(/[a-z]{3}/.test(code))
    && !(/px$/i.test(code) && /^\d+$/.test(code.slice(0, -2)));
}

interface KeywordSpan { start: number; end: number }

/** 关键词边界：英文关键词不能是更长拉丁单词的一部分（`otpx`、`code issue` 不算）。 */
function keywordSpans(source: string): KeywordSpan[] {
  const spans: KeywordSpan[] = [];
  for (const match of source.matchAll(OTP_KEYWORDS)) {
    const start = match.index ?? 0;
    const end = start + match[0].length;
    const first = match[0].charAt(0);
    const last = match[0].charAt(match[0].length - 1);
    if (LATIN_ALNUM.test(first) && LATIN_ALNUM.test(source.charAt(start - 1))) continue;
    if (LATIN_ALNUM.test(last) && LATIN_ALNUM.test(source.charAt(end))) continue;
    spans.push({ start, end });
  }
  return spans;
}

/** 关键词与数字之间只隔空格/冒号/破折号时，算「紧邻关键词」。 */
function followsKeyword(source: string, start: number): boolean {
  const prefix = source.slice(Math.max(0, start - 24), start);
  const matches = [...prefix.matchAll(OTP_KEYWORDS)];
  const last = matches[matches.length - 1];
  if (!last) return false;
  const gap = prefix.slice((last.index ?? 0) + last[0].length);
  return /^[\s:：\-]*$/.test(gap);
}

/** 6 位以上等差递增/递减（123456、654321）当占位数字排除。 */
function isSequential(code: string): boolean {
  if (code.length < 6) return false;
  const step = Number(code.charAt(1)) - Number(code.charAt(0));
  if (step !== 1 && step !== -1) return false;
  for (let i = 2; i < code.length; i += 1) {
    if (Number(code.charAt(i)) - Number(code.charAt(i - 1)) !== step) return false;
  }
  return true;
}

/** 候选所在的空白分隔片段是 URL 或邮箱（含 `@` / `http://` / `www.`）时不算验证码。 */
function inUrlOrEmail(source: string, start: number, end: number): boolean {
  let left = start;
  let right = end;
  while (left > 0 && URL_TOKEN_CHARS.test(source.charAt(left - 1))) left -= 1;
  while (right < source.length && URL_TOKEN_CHARS.test(source.charAt(right))) right += 1;
  const token = source.slice(left, right).toLowerCase();
  return token.includes('@') || /^(https?:\/\/|www\.)/.test(token);
}

/** 数字前 12 字内以订单/编号/金额/电话等标签结尾时排除（标签必须紧贴数字）。 */
function hasExcludedLabel(source: string, start: number): boolean {
  const raw = source.slice(Math.max(0, start - 12), start).replace(/[\s:：#-]+$/, '');
  return CJK_LABELS.test(raw) || LATIN_LABELS.test(raw);
}

/** 金额、单位、小数、千分位、日期/时间、版本号、`PR #` 等邻近信号。 */
function hasNoiseNeighborhood(source: string, start: number, end: number): boolean {
  const prev = source.charAt(start - 1);
  const prev2 = source.charAt(start - 2);
  const next = source.charAt(end);
  const next2 = source.charAt(end + 1);
  if (CURRENCY.test(prev)) return true;
  if (UNIT_AFTER.test(source.slice(end))) return true;
  const separator = /[.,:/\\-]/;
  if (separator.test(prev) && DIGIT.test(prev2)) return true;
  if (separator.test(next) && DIGIT.test(next2)) return true;
  if (prev === '#' || prev === '№') return true;
  if (next === '年' || next === '月' || next === '日') return true;
  return false;
}

/** 单个候选是否可当验证码：形状、上下文、相邻标签全部过关才算。 */
function isCandidate(source: string, start: number, end: number): boolean {
  const code = source.slice(start, end);
  if (/^[A-Za-z0-9]+$/.test(code) && !/^\d+$/.test(code) && !isValidAlnumMix(code)) return false;
  if (DIGIT.test(source.charAt(start - 1)) || DIGIT.test(source.charAt(end))) return false;
  if (LATIN_ALNUM.test(source.charAt(start - 1)) || LATIN_ALNUM.test(source.charAt(end))) return false;
  if (REPEATED.test(code) || isSequential(code)) return false;
  if (DATE_8.test(code)) return false;
  if (YEAR_4.test(code) && !followsKeyword(source, start)) return false;
  if (inUrlOrEmail(source, start, end)) return false;
  if (hasExcludedLabel(source, start)) return false;
  return !hasNoiseNeighborhood(source, start, end);
}

/** 关键词后窗口里第一个合格候选。 */
function firstAfter(source: string, from: number): string | null {
  const window = source.slice(from, from + AFTER_WINDOW);
  for (const match of window.matchAll(CANDIDATES)) {
    const start = from + (match.index ?? 0);
    if (isCandidate(source, start, start + match[0].length)) return match[0];
  }
  return null;
}

/** 关键词前窗口里最靠近关键词的合格候选。 */
function closestBefore(source: string, to: number): string | null {
  const from = Math.max(0, to - BEFORE_WINDOW);
  const matches = [...source.slice(from, to).matchAll(CANDIDATES)];
  for (let i = matches.length - 1; i >= 0; i -= 1) {
    const match = matches[i];
    if (!match) continue;
    const start = from + (match.index ?? 0);
    if (isCandidate(source, start, start + match[0].length)) return match[0];
  }
  return null;
}

/** 从邮件里提取 4–8 位验证码；主题与正文必须一起传进来判定。没有关键词命中时返回 null。 */
export function extractOtpCode(text: string, subject = ''): string | null {
  const source = `${subject}\n${text}`.slice(0, MAX_SCAN_CHARS);
  for (const span of keywordSpans(source)) {
    const after = firstAfter(source, span.end);
    if (after) return after;
    const before = closestBefore(source, span.start);
    if (before) return before;
  }
  return null;
}

/** 形状复核：服务端已返回的验证码在客户端再过一遍（4–8 位，非全同，非 6 位以上顺序数字）。 */
export function isPlausibleOtpCode(code: string): boolean {
  const value = (code ?? '').trim();
  const numeric = /^\d{4,8}$/.test(value);
  const mixed = isValidAlnumMix(value);
  return (numeric || mixed)
    && !REPEATED.test(value)
    && !isSequential(value);
}
