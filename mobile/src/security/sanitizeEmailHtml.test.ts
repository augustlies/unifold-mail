/**
 * 安全邮件 HTML 消毒器的 XSS 向量回归（M9-T07a）。
 *
 * 每条用例对应一个真实攻击面：脚本、事件属性、协议混淆、SVG/iframe、表单、外链图与 CSP。
 * 断言只看「输出里有没有危险片段」，不打印邮件正文，也不涉及任何凭据。
 */
import * as Crypto from 'expo-crypto';

import { extractOtpCode, sanitizeEmailHtml } from './sanitizeEmailHtml';
import { palettes } from '../theme/tokens';

// nonce 必须来自密码学随机源：这里把原生模块换成可控假实现，断言「确实调了它」。
jest.mock('expo-crypto', () => ({
  getRandomBytes: jest.fn((bytes: number) => Uint8Array.from({ length: bytes }, () => Math.floor(Math.random() * 256))),
}));

/** 取 `<body>` 与内置高度脚本之间的正文，避免把 CSP/脚本本身算进断言。 */
function bodyOf(html: string): string {
  const start = html.indexOf('<body>') + '<body>'.length;
  const body = html.slice(start, html.indexOf('<script nonce='));
  return body.replace(/^<div id="uf-wrap"><div id="uf-content">([\s\S]*)<\/div><\/div>$/, '$1');
}

describe('sanitizeEmailHtml：标签与属性白名单', () => {
  it('高度脚本阻止同步重入，并且只上报变化后的正高度', () => {
    const { html } = sanitizeEmailHtml('<p>正文</p>');
    expect(html).toMatch(/var busy = false, lastH = 0;\s*function report\(\) \{\s*if \(busy\) return;\s*busy = true;\s*content.style/);
    expect(html).toContain('setTimeout(function(){ busy = false; }, 0)');
    expect(html).toMatch(/if \(height > 0 && height !== lastH\) \{\s*lastH = height;\s*window.ReactNativeWebView.postMessage/);
  });

  it('邮件节点位于可缩放内容包装层，固定宽内容等比缩放并按缩放高度上报', () => {
    const { html, nonce } = sanitizeEmailHtml('<table style="width:680px"><tr><td>账单</td></tr></table>');
    expect(html).toContain('<div id="uf-wrap"><div id="uf-content"><table');
    expect(html).toContain('#uf-wrap{width:100%;overflow:hidden}');
    expect(html).toContain('#uf-content{display:flow-root;transform-origin:top left}');
    expect(html).toContain('line-height:1.65;overflow-wrap:break-word;word-break:break-word;');
    expect(html).toContain('Math.max(0.45, vw / width)');
    expect(html).toContain("content.style.transform = 'scale(' + scale + ')'");
    expect(html).toContain("wrap.style.height = height + 'px'");
    expect(html).toContain('height: height');
    expect(html.match(/<script\b/g)).toHaveLength(1);
    expect(html).toContain(`script-src 'nonce-${nonce}'`);
    expect(html).toContain(`<script nonce="${nonce}">`);
  });

  it('丢弃 <script> 及其内容，保留正常段落', () => {
    const { html } = sanitizeEmailHtml('<p>你好</p><script>alert(1)</script><p>再见</p>');
    expect(bodyOf(html)).toBe('<p>你好</p><p>再见</p>');
    expect(html).not.toContain('alert(1)');
  });

  it('丢弃 img 的 onerror 事件属性，保留 src/alt', () => {
    const body = bodyOf(sanitizeEmailHtml('<img src="https://cdn.test/a.png" alt="图" onerror="alert(1)">').html);
    expect(body).toBe('<img src="https://cdn.test/a.png" alt="图">');
    expect(body).not.toContain('onerror');
  });

  it('大小写混淆的 JaVaScRiPt: 链接被清空', () => {
    const body = bodyOf(sanitizeEmailHtml('<a href="JaVaScRiPt:alert(1)">点我</a>').html);
    expect(body).toBe('<a>点我</a>');
  });

  it('实体编码与控制字符混淆的 javascript: 链接同样被清空', () => {
    const html = sanitizeEmailHtml('<a href="&#106;avascript&#58;alert(1)">a</a><a href="java\tscript:alert(1)">b</a>').html;
    expect(bodyOf(html)).toBe('<a>a</a><a>b</a>');
  });

  it('svg/onload 整块丢弃', () => {
    const html = sanitizeEmailHtml('<p>正文</p><svg onload="alert(1)"><circle r="4"></circle></svg>').html;
    expect(bodyOf(html)).toBe('<p>正文</p>');
    expect(html).not.toContain('onload');
  });

  it('iframe 与 srcdoc 整块丢弃', () => {
    const html = sanitizeEmailHtml('<iframe srcdoc="<script>alert(1)</script>"></iframe><p>后文</p>').html;
    expect(bodyOf(html)).toBe('<p>后文</p>');
    expect(html).not.toContain('srcdoc');
    expect(html).not.toContain('<iframe');
  });

  it('form 及其输入整块丢弃', () => {
    const html = sanitizeEmailHtml('<form action="https://evil.test"><input name="p"><button>提交</button></form><p>正文</p>').html;
    expect(bodyOf(html)).toBe('<p>正文</p>');
    expect(html).not.toContain('evil.test');
  });

  it('meta/base/link/style/object/embed 一律丢弃', () => {
    const html = sanitizeEmailHtml(
      '<meta http-equiv="refresh" content="0;url=https://evil.test"><base href="https://evil.test">' +
        '<link rel="stylesheet" href="https://evil.test/x.css"><style>body{display:none}</style>' +
        '<object data="x.swf"></object><embed src="x.swf"><p>正文</p>',
    ).html;
    expect(bodyOf(html)).toBe('<p>正文</p>');
    expect(html).not.toContain('evil.test');
    expect(html).not.toContain('display:none');
  });

  it('内联样式里的 url()/expression() 声明被丢弃，正常声明保留', () => {
    const body = bodyOf(sanitizeEmailHtml(
      '<div style="color:#333;background:url(https://evil.test/a.png);width:expression(alert(1));padding:4px">x</div>',
    ).html);
    expect(body).toBe('<div style="color:#333;padding:4px">x</div>');
  });

  it('属性值里的引号被重新转义，不会逃出属性', () => {
    const body = bodyOf(sanitizeEmailHtml('<div title=\'a" onmouseover="alert(1)\'>x</div>').html);
    expect(body).toBe('<div title="a&quot; onmouseover=&quot;alert(1)">x</div>');
  });
});

describe('sanitizeEmailHtml：内联样式的转义与注释绕过', () => {
  it('CSS 十六进制转义还原后再判危险声明（u\\72 l( 即 url(）', () => {
    const body = bodyOf(sanitizeEmailHtml('<div style="background:u\\72 l(https://evil.test/a.png);color:#333">x</div>').html);
    expect(body).toBe('<div style="color:#333">x</div>');
  });

  it('用注释拆开的 url( 同样被丢弃', () => {
    const body = bodyOf(sanitizeEmailHtml('<div style="background:u/**/rl(https://evil.test/a.png)">x</div>').html);
    expect(body).toBe('<div>x</div>');
  });

  it('转义写法的 expression( 与 @import 被丢弃', () => {
    const body = bodyOf(sanitizeEmailHtml(
      '<div style="width:\\65\\78\\70\\72\\65\\73\\73\\69\\6f\\6e(alert(1));background:\\40 import url(https://evil.test/x.css)">x</div>',
    ).html);
    expect(body).toBe('<div>x</div>');
  });

  it('image-set( 里的外链图片声明被丢弃', () => {
    const body = bodyOf(sanitizeEmailHtml('<div style="background:image-set(&quot;https://evil.test/a.png&quot; 1x)">x</div>').html);
    expect(body).toBe('<div>x</div>');
  });
});

describe('sanitizeEmailHtml：链接与图片协议', () => {
  it('放行 https/http 链接与 mailto，其余协议清空', () => {
    const body = bodyOf(sanitizeEmailHtml(
      '<a href="https://ok.test">1</a><a href="http://ok.test">2</a><a href="mailto:a@b.test">3</a>' +
        '<a href="vbscript:msgbox(1)">4</a><a href="file:///etc/passwd">5</a><a href="/relative">6</a>',
    ).html);
    expect(body).toBe(
      '<a href="https://ok.test">1</a><a href="http://ok.test">2</a><a href="mailto:a@b.test">3</a><a>4</a><a>5</a><a>6</a>',
    );
  });

  it('外链图片默认保留（D-22），并注入 no-referrer 与严格 CSP', () => {
    const { html, nonce } = sanitizeEmailHtml('<img src="https://cdn.test/logo.png">');
    expect(bodyOf(html)).toBe('<img src="https://cdn.test/logo.png">');
    expect(html).toContain('<meta name="referrer" content="no-referrer">');
    expect(html).toContain(
      `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}'; ` +
        `style-src 'unsafe-inline'; img-src https: http: data: cid:; font-src data:;">`,
    );
    expect(html).toContain(`<script nonce="${nonce}">`);
  });

  it('cid: 与位图 data: 图片保留，文本 data:/file: 图片清空', () => {
    const body = bodyOf(sanitizeEmailHtml(
      '<img src="cid:logo@test"><img src="data:image/png;base64,iVBORw0KGgo=">' +
        '<img src="data:text/html;base64,PHNjcmlwdD4="><img src="file:///sdcard/a.png">',
    ).html);
    expect(body).toBe('<img src="cid:logo@test"><img src="data:image/png;base64,iVBORw0KGgo="><img><img>');
  });

  it('nonce 由 expo-crypto 的 16 字节密码学随机数编码而来，不用 Math.random', () => {
    const spy = Crypto.getRandomBytes as unknown as jest.Mock;
    spy.mockClear();
    const { nonce } = sanitizeEmailHtml('<p>x</p>');
    expect(spy).toHaveBeenCalledWith(16);
    const bytes = spy.mock.results[0]?.value as Uint8Array;
    expect(nonce).toBe(Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join(''));
  });

  it('每次渲染换新 nonce，不复用', () => {
    const first = sanitizeEmailHtml('<p>a</p>');
    const second = sanitizeEmailHtml('<p>a</p>');
    expect(first.nonce).toMatch(/^[0-9a-f]{32}$/);
    expect(first.nonce).not.toBe(second.nonce);
  });
});

describe('sanitizeEmailHtml：主题自适应与相对字号', () => {
  it('浅色注入白底黑字，深色注入暗底亮字', () => {
    const light = sanitizeEmailHtml('<p>正文</p>', { scheme: 'light' });
    const dark = sanitizeEmailHtml('<p>正文</p>', { scheme: 'dark' });
    expect(light.palette.background).toBe(palettes.light.reading);
    expect(dark.palette.background).toBe(palettes.dark.reading);
    expect(light.html).toContain(`background:${palettes.light.reading};color:${palettes.light.text}`);
    expect(dark.html).toContain(`background:${palettes.dark.reading};color:${palettes.dark.text}`);
  });

  it('深色下邮件自带的近白底改成暗底、近黑字改成亮字，避免刺眼白块', () => {
    const body = bodyOf(sanitizeEmailHtml(
      '<td bgcolor="#FFFFFF" style="background:#fff;color:#000">x</td><td style="background:#2E2963">y</td>',
      { scheme: 'dark' },
    ).html);
    expect(body).toBe(`<td bgcolor="${palettes.dark.reading}" style="background:${palettes.dark.reading};color:${palettes.dark.text}">x</td><td style="background:#2E2963">y</td>`);
  });

  it('浅色下不改写邮件自带的颜色', () => {
    const body = bodyOf(sanitizeEmailHtml('<td bgcolor="#FFFFFF" style="color:#000">x</td>', { scheme: 'light' }).html);
    expect(body).toBe('<td bgcolor="#FFFFFF" style="color:#000">x</td>');
  });

  it('字号 px 转成相对单位 rem，随系统字体缩放', () => {
    const body = bodyOf(sanitizeEmailHtml('<span style="font-size:16px;line-height:24px">x</span>').html);
    expect(body).toBe('<span style="font-size:1rem;line-height:24px">x</span>');
  });

  it('没有 HTML 正文时用纯文本兜底，并转义尖括号', () => {
    const body = bodyOf(sanitizeEmailHtml('', { plainText: '第一行\n<b>第二行</b>' }).html);
    expect(body).toBe('第一行<br>&lt;b&gt;第二行&lt;/b&gt;');
  });
});

describe('extractOtpCode：消毒器模块的兼容转出（M9-FX5 起实现在 ./otpCode）', () => {
  it('仍可从 sanitizeEmailHtml 取到严格提取函数', () => {
    expect(extractOtpCode('您的验证码是 482913')).toBe('482913');
    expect(extractOtpCode('订单号 482913 已发货')).toBeNull();
  });
});
