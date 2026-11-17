/**
 * 归一（Unifold）安卓安全邮件 HTML 消毒器（M9-T07a）。Hermes 没有浏览器 DOM，所以不用 DOMPurify：
 * `htmlparser2` 解析成节点树后**按白名单重新拼一份 HTML**——script/iframe/object/embed/form/meta/
 * base/link/style/svg 等连内容一起丢，`on*`、`srcdoc`、`srcset` 不认，`href`/`src` 只放行
 * `https:`/`http:`（链接另加 `mailto:`）、图片另加 `cid:` 与 `data:image/*;base64`；属性值全部重新
 * 转义。每次渲染用 `expo-crypto` 的密码学随机数生成一次性 nonce 拼严格 CSP（`default-src 'none'`），
 * 只放行内置的 12 行高度上报脚本；外链图片按 D-22 默认保留、靠 `no-referrer` 不带 Referer。深色
 * 下把邮件自带的近白底改成暗底、近黑字改成亮字；字号只用相对单位（`100%` + `rem`）随系统字体缩放。
 */
import * as Crypto from 'expo-crypto';
import { parseDocument } from 'htmlparser2';

import { dark as inkGlaze, light as porcelain } from '../theme/tokens';
const ALLOWED_TAGS = new Set(( // 白名单外的标签连子内容一起丢
  'a abbr address article aside b big blockquote br caption center cite code col colgroup dd del div dl dt ' +
  'em figcaption figure font footer h1 h2 h3 h4 h5 h6 header hr i img ins li main ol p pre q s section ' +
  'small span strike strong sub sup table tbody td tfoot th thead tr u ul wbr').split(' '));
const VOID_TAGS = new Set(['br', 'col', 'hr', 'img', 'wbr']); // 自闭合标签
const UNWRAP_TAGS = new Set(['html', 'body']); // 只拆壳、保留子节点
const GLOBAL_ATTRS = new Set(['align', 'bgcolor', 'color', 'dir', 'height', 'lang', 'style', 'title', 'valign', 'width']);
const TAG_ATTRS: Record<string, readonly string[]> = { // 按标签追加的属性
  a: ['href'], img: ['src', 'alt', 'border'], table: ['border', 'cellpadding', 'cellspacing'],
  td: ['colspan', 'rowspan'], th: ['colspan', 'rowspan'], ol: ['start', 'type'], ul: ['type'],
  li: ['value'], font: ['face', 'size'] };
/** 正文配色：缺省取白瓷 / 墨釉令牌（`SafeEmailWebView` 会传当前主题的同一批角色）。 */
export interface EmailPalette {
  background: string; surface: string; text: string; link: string; muted: string; border: string;
}
const PALETTES: Record<'light' | 'dark', EmailPalette> = {
  light: {
    background: porcelain.reading, surface: porcelain.reading, text: porcelain.text,
    link: porcelain.accent, muted: porcelain.textMuted, border: porcelain.outline,
  },
  dark: {
    background: inkGlaze.reading, surface: inkGlaze.reading, text: inkGlaze.text,
    link: inkGlaze.accent, muted: inkGlaze.textMuted, border: inkGlaze.outline,
  },
};
const MAX_INPUT_CHARS = 2_000_000; const MAX_DEPTH = 64; // 输入上限；嵌套深度上限（防打爆递归）
/** 内联样式里出现这些片段就整条丢弃（可外链、可执行、可覆盖整页）。 */
const UNSAFE_STYLE = /url\s*\(|image-set\s*\(|expression\s*\(|@import|javascript:|vbscript:|behavior\s*:|-moz-binding|position\s*:\s*fixed/i;
const SAFE_DATA_IMAGE = /^data:image\/(png|jpe?g|gif|webp);base64,[a-z0-9+/=]+$/i; // 只认纯 base64 位图
interface DomNode {
  type: string; name?: string; data?: string; attribs?: Record<string, string>; children?: DomNode[];
}
export interface SanitizeEmailHtmlOptions {
  scheme?: 'light' | 'dark'; // 生效深浅色（跟随系统或手动主题）
  palette?: Partial<EmailPalette>; // 覆盖配色（`SafeEmailWebView` 传当前主题语义色）
  plainText?: string; // 没有 HTML 正文时的纯文本兜底
}
export interface SanitizedEmailHtml {
  html: string; // 可直接交给 WebView 的完整文档
  nonce: string; // 本次渲染的一次性 CSP nonce
  palette: EmailPalette; // 实际配色（供容器底色对齐，避免闪白）
}

const escapeText = (value: string): string => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escapeAttr = (value: string): string => escapeText(value).replace(/"/g, '&quot;');
/** 去掉控制字符与空白后再判协议，挡住 `java\nscript:` 这类混淆。 */
function safeUrl(value: string, kind: 'link' | 'image'): string {
  const url = value.replace(/[\u0000-\u0020\u007f]+/g, '');
  if (!url) return '';
  if (/^(javascript|vbscript|file|blob|filesystem|content|intent|jar|about):/i.test(url)) return '';
  if (kind === 'link') return /^(https?:\/\/|mailto:)/i.test(url) ? url : '';
  if (/^https?:\/\//i.test(url) || /^cid:[^\s"'<>]+$/i.test(url)) return url;
  return SAFE_DATA_IMAGE.test(url) ? url : '';
}
/** 颜色亮度（0–1）；不是单一 hex/rgb 颜色时返回 null（渐变等原样保留）。 */
function luminance(raw: string): number | null {
  const value = raw.trim().toLowerCase();
  if (value === 'white' || value === 'black') return value === 'white' ? 1 : 0;
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(value)?.[1];
  const rgb = hex
    ? (hex.length === 3 ? [hex[0], hex[1], hex[2]].map((c) => parseInt(`${c}${c}`, 16)) : [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)))
    : /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})/.exec(value)?.slice(1).map(Number);
  if (!rgb || rgb.length < 3) return null;
  return (0.2126 * (rgb[0] ?? 0) + 0.7152 * (rgb[1] ?? 0) + 0.0722 * (rgb[2] ?? 0)) / 255;
}
/** 深色模式下的颜色改写：近白底 → 暗底，近黑字 → 亮字。 */
function adaptColor(value: string, role: 'text' | 'background', palette: EmailPalette): string {
  const level = luminance(value);
  if (level === null) return value;
  if (role === 'background') return level > 0.7 ? palette.surface : value;
  return level < 0.3 ? palette.text : value;
}
const CSS_COMMENT = /\/\*[\s\S]*?(?:\*\/|$)/g; // 未闭合的注释也一并剥掉
const CSS_ESCAPE = /\\(?:([0-9a-f]{1,6})[ \t\r\n\f]?|([\s\S]))/gi;
/** 先剥 CSS 注释、再还原 `\75\72\6c` 这类转义，避免用注释拆开 url 之类的写法绕过过滤。 */
const normalizeCss = (source: string): string =>
  source.replace(CSS_COMMENT, '').replace(CSS_ESCAPE, (_match, hex?: string, char?: string) => {
    const code = hex ? Number.parseInt(hex, 16) : 0;
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : hex ? '' : char ?? '';
  });
/** 过滤内联样式：丢危险声明，深色下改颜色，字号 px → rem（跟随根字号缩放）。 */
function cleanStyle(style: string, dark: boolean, palette: EmailPalette): string {
  const kept: string[] = [];
  for (const declaration of normalizeCss(style).split(';')) {
    const split = declaration.indexOf(':');
    const prop = split < 0 ? '' : declaration.slice(0, split).trim().toLowerCase();
    let value = split < 0 ? '' : declaration.slice(split + 1).trim();
    if (!prop || !value || UNSAFE_STYLE.test(declaration)) continue;
    const px = prop === 'font-size' ? /^(\d+(?:\.\d+)?)px$/i.exec(value)?.[1] : undefined;
    if (px) value = `${Math.round((Number(px) / 16) * 1000) / 1000}rem`;
    if (dark && (prop === 'color' || prop === 'background' || prop === 'background-color')) value = adaptColor(value, prop === 'color' ? 'text' : 'background', palette);
    kept.push(`${prop}:${value}`);
  }
  return kept.join(';');
}
/** 按白名单挑属性，值重新转义。 */
function cleanAttrs(tag: string, attribs: Record<string, string>, dark: boolean, palette: EmailPalette): string {
  const extra = TAG_ATTRS[tag] ?? [];
  const parts: string[] = [];
  for (const [rawName, rawValue] of Object.entries(attribs)) {
    const name = rawName.toLowerCase();
    if (name === 'srcdoc' || name.startsWith('on') || (!GLOBAL_ATTRS.has(name) && !extra.includes(name))) continue;
    let value = rawValue.trim();
    if (name === 'href') value = safeUrl(value, 'link');
    else if (name === 'src') value = safeUrl(value, 'image');
    else if (name === 'style') value = cleanStyle(value, dark, palette);
    else if (dark && (name === 'bgcolor' || name === 'color')) value = adaptColor(value, name === 'color' ? 'text' : 'background', palette);
    if (value) parts.push(`${name}="${escapeAttr(value)}"`);
  }
  return parts.length ? ` ${parts.join(' ')}` : '';
}
/** 递归重建 HTML：白名单外的标签连子内容一起丢，容器标签只拆壳。 */
function serialize(nodes: readonly DomNode[], dark: boolean, palette: EmailPalette, depth = 0): string {
  if (depth > MAX_DEPTH) return '';
  let out = '';
  for (const node of nodes) {
    if (node.type === 'text') { out += escapeText(node.data ?? ''); continue; }
    if (node.type !== 'tag') continue;
    const tag = (node.name ?? '').toLowerCase(); if (tag === 'head') continue;
    const children = node.children ?? [];
    if (UNWRAP_TAGS.has(tag)) { out += serialize(children, dark, palette, depth + 1); continue; }
    if (!ALLOWED_TAGS.has(tag)) continue;
    const attrs = cleanAttrs(tag, node.attribs ?? {}, dark, palette);
    if (VOID_TAGS.has(tag)) { out += `<${tag}${attrs}>`; continue; }
    out += `<${tag}${attrs}>${serialize(children, dark, palette, depth + 1)}</${tag}>`;
  }
  return out;
}
/** 纯文本兜底：逐行转义后以 `<br>` 连接，交给同一套白名单与样式处理。 */
const plainTextToHtml = (text: string): string => text.split(/\r?\n/).map(escapeText).join('<br>');
/** 一次性 CSP nonce（16 字节密码学随机 hex；只用于放行内置高度脚本，不参与任何凭据）。 */
const randomNonce = (): string =>
  Array.from(Crypto.getRandomBytes(16), (byte) => byte.toString(16).padStart(2, '0')).join('');
/** 12 行高度上报脚本：唯一被 nonce 放行的脚本。 */
function heightScript(nonce: string): string {
  return `<script nonce="${nonce}">
  (function () {
    function report() {
      var d = document.documentElement, b = document.body;
      var h = Math.max(d ? d.scrollHeight : 0, b ? b.scrollHeight : 0, b ? b.offsetHeight : 0);
      if (h > 0) window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'height', height: h }));
    }
    window.addEventListener('load', report);
    window.addEventListener('resize', report);
    if (window.ResizeObserver) new ResizeObserver(report).observe(document.body);
    setTimeout(report, 80);
    setTimeout(report, 400);
  })();
</script>`;
}
/** 正文基础样式：字号只用相对单位，随系统字体缩放；深色下不再出现白块。 */
function baseStyle(palette: EmailPalette, dark: boolean): string {
  return [
    'html,body{margin:0;padding:0}',
    `body{background:${palette.background};color:${palette.text};font-family:sans-serif;font-size:100%;line-height:1.5;overflow-wrap:break-word;-webkit-text-size-adjust:100%}`,
    `a{color:${palette.link}}`, 'img{max-width:100%;height:auto}', 'pre{white-space:pre-wrap}', 'table{max-width:100%;border-collapse:collapse}', 'td,th{overflow-wrap:break-word}',
    `blockquote{margin:0 0 0 12px;padding-left:12px;border-left:1px solid ${palette.border};color:${palette.muted}}`,
    dark ? `hr{border:0;border-top:1px solid ${palette.border}}` : ''].join('');
}
/** 消毒邮件 HTML，返回可直接交给 WebView 的完整文档；每次调用都换新 nonce，不缓存。 */
export function sanitizeEmailHtml(rawHtml: string, options: SanitizeEmailHtmlOptions = {}): SanitizedEmailHtml {
  const dark = options.scheme === 'dark';
  const palette: EmailPalette = { ...PALETTES[dark ? 'dark' : 'light'], ...options.palette };
  const nonce = randomNonce(); const source = (rawHtml || plainTextToHtml(options.plainText ?? '')).slice(0, MAX_INPUT_CHARS);
  const tree = parseDocument(source, { decodeEntities: true }) as unknown as DomNode;
  const csp = `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; img-src https: http: data: cid:; font-src data:;`;
  const html = [
    '<!doctype html><html><head>', '<meta charset="utf-8">', '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="referrer" content="no-referrer">', `<meta http-equiv="Content-Security-Policy" content="${csp}">`,
    `<style>${baseStyle(palette, dark)}</style>`, '</head><body>',
    serialize(tree.children ?? [], dark, palette), heightScript(nonce), '</body></html>',
  ].join('');
  return { html, nonce, palette };
}
const OTP_KEYWORDS = /(验证码|校验码|动态码|确认码|激活码|verification code|security code|login code|one[- ]?time (?:code|password)|passcode|otp)/i;
const NOT_OTP = /^(?:19|20)\d{2}$|^(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])$|^(?:0{4,}|1{4,}|12345678)$/; // 年份/日期/纯重复数字
/** 从邮件纯文本里提取 4–8 位验证码（纯函数，不联网、不写日志）：先取关键词后 60 字内的候选，
 * 再取关键词前 20 字内的，最后全文兜底；跳过被更长数字串包住的片段（电话、订单号）。 */
export function extractOtpCode(text: string): string | null {
  const source = (text ?? '').slice(0, 20_000);
  const candidates: { code: string; index: number }[] = [];
  for (const match of source.matchAll(/\d{4,8}/g)) {
    const code = match[0]; const index = match.index ?? 0;
    if (/\d/.test(source.charAt(index - 1)) || /\d/.test(source.charAt(index + code.length))) continue;
    if (!NOT_OTP.test(code)) candidates.push({ code, index });
  }
  const keyword = OTP_KEYWORDS.exec(source);
  if (keyword) {
    const end = (keyword.index ?? 0) + keyword[0].length;
    const after = candidates.find((item) => item.index >= end && item.index - end <= 60); if (after) return after.code;
    const before = [...candidates].reverse().find((item) => item.index < end && end - item.index <= 20 + keyword[0].length);
    if (before) return before.code;
  }
  return candidates[0]?.code ?? null;
}
