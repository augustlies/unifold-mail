/**
 * `SafeEmailWebView` 的安全边界回归（M9-T07a）：消毒后的文档、最小能力 WebView 配置、
 * 跳转拦截、高度上报与深色适配。原生 WebView 在 jest 里不存在，用普通 `View` 代替并直接
 * 调用组件传下去的回调，断言的是「我们交给原生层的参数」，不涉及真机渲染。
 */
import type { ComponentProps } from 'react';

import { act, render } from '@testing-library/react-native';
import { Linking, PixelRatio, StyleSheet } from 'react-native';

import { setMobileLocale } from '../i18n/mobileI18n';
import { ThemeContext, type ThemeContextValue } from '../theme/ThemeProvider';
import { dark, light } from '../theme/tokens';
import { MIN_BODY_HEIGHT, SafeEmailWebView } from './SafeEmailWebView';

// 原生组件：保留全部 props 以便断言，渲染成普通 View。
jest.mock('react-native-webview', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  const RN = jest.requireActual<typeof import('react-native')>('react-native');
  return { WebView: (props: Record<string, unknown>) => React.createElement(RN.View, props) };
});

setMobileLocale('zh-CN');

const LIGHT: ThemeContextValue = { mode: 'light', scheme: 'light', colors: light, reduceMotion: false, setMode: () => {} };
const DARK: ThemeContextValue = { mode: 'dark', scheme: 'dark', colors: dark, reduceMotion: false, setMode: () => {} };

async function renderBody(props: Partial<ComponentProps<typeof SafeEmailWebView>> = {}, theme = LIGHT) {
  const onHeightChange = jest.fn();
  const view = await render(
    <ThemeContext.Provider value={theme}>
      <SafeEmailWebView html="<p>正文</p>" onHeightChange={onHeightChange} {...props} />
    </ThemeContext.Provider>,
  );
  return { view, onHeightChange, webview: view.getByTestId('safe-email-webview') };
}

describe('SafeEmailWebView：交给原生层的配置', () => {
  it('只认 about:blank，关掉本地文件、跨源访问、混合内容与 DOM 存储', async () => {
    const { webview } = await renderBody();
    expect(webview.props.originWhitelist).toEqual(['about:blank']);
    expect(webview.props.allowFileAccess).toBe(false);
    expect(webview.props.allowUniversalAccessFromFileURLs).toBe(false);
    expect(webview.props.mixedContentMode).toBe('never');
    expect(webview.props.domStorageEnabled).toBe(false);
    expect(webview.props.setSupportMultipleWindows).toBe(false);
    expect(webview.props.scrollEnabled).toBe(false);
    expect(webview.props.incognito).toBe(true);
  });

  it('源文档是消毒后的 HTML：没有脚本注入，但带 no-referrer 与 nonce CSP', async () => {
    const { webview } = await renderBody({ html: '<p>你好</p><script>alert(1)</script><img src="https://cdn.test/a.png">' });
    const html = String(webview.props.source.html);
    expect(html).not.toContain('alert(1)');
    expect(html).toContain('referrer" content="no-referrer');
    expect(html).toMatch(/script-src 'nonce-[0-9a-f]{32}'/);
    expect(html).toContain('<img src="https://cdn.test/a.png">');
    expect(html).toContain('<div id="uf-wrap"><div id="uf-content"><p>你好</p>');
    expect(html).toContain('Math.max(0.45, vw / width)');
    expect(html).toContain("wrap.style.height = height + 'px'");
    expect(html.match(/<script\b/g)).toHaveLength(1);
  });

  it('字号跟随系统字体缩放（textZoom 取 fontScale 百分比）', async () => {
    const spy = jest.spyOn(PixelRatio, 'getFontScale').mockReturnValue(1.3);
    const { webview } = await renderBody();
    expect(webview.props.textZoom).toBe(130);
    spy.mockRestore();
  });

  it('没有 HTML 正文时用纯文本兜底', async () => {
    const { webview } = await renderBody({ html: '', plainText: '第一行\n第二行' });
    expect(String(webview.props.source.html)).toContain('第一行<br>第二行');
  });

  it('读屏标签缺省为「邮件正文」，可被 title 覆盖', async () => {
    expect((await renderBody()).webview.props.accessibilityLabel).toBe('邮件正文');
    expect((await renderBody({ title: '审批预览' })).webview.props.accessibilityLabel).toBe('审批预览');
  });
});

describe('SafeEmailWebView：跳转拦截', () => {
  it('首帧 about:blank 放行', async () => {
    const { webview } = await renderBody();
    expect(webview.props.onShouldStartLoadWithRequest({ url: 'about:blank' })).toBe(true);
  });

  it('https/http/mailto 交给系统外部打开，WebView 内不导航', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(true as never);
    const { webview } = await renderBody();
    for (const url of ['https://unifold.test/a', 'http://unifold.test/b', 'mailto:ada@example.test']) {
      expect(webview.props.onShouldStartLoadWithRequest({ url })).toBe(false);
    }
    expect(open.mock.calls.map(([url]) => url)).toEqual([
      'https://unifold.test/a', 'http://unifold.test/b', 'mailto:ada@example.test',
    ]);
    open.mockRestore();
  });

  it('javascript:/data:/file: 等一律拦下且不交给系统', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(true as never);
    const { webview } = await renderBody();
    for (const url of ['javascript:alert(1)', 'data:text/html,<script>alert(1)</script>', 'file:///etc/passwd', 'intent://x']) {
      expect(webview.props.onShouldStartLoadWithRequest({ url })).toBe(false);
    }
    expect(open).not.toHaveBeenCalled();
    open.mockRestore();
  });
});

describe('SafeEmailWebView：高度上报', () => {
  const heightOf = (webview: { props: Record<string, unknown> }) => StyleSheet.flatten(webview.props.style as never)?.height;

  it('收到 height 消息后按上报值撑高并回调', async () => {
    const { webview, onHeightChange } = await renderBody();
    expect(heightOf(webview)).toBe(MIN_BODY_HEIGHT);
    await act(() => webview.props.onMessage({ nativeEvent: { data: '{"type":"height","height":321.4}' } }));
    expect(heightOf(webview)).toBe(322);
    expect(onHeightChange).toHaveBeenCalledWith(322);
  });

  it('非高度消息、坏 JSON 与过小的值都忽略，保持最小高度', async () => {
    const { webview, onHeightChange } = await renderBody();
    await act(() => {
      webview.props.onMessage({ nativeEvent: { data: 'not-json' } });
      webview.props.onMessage({ nativeEvent: { data: '{"type":"other","height":500}' } });
      webview.props.onMessage({ nativeEvent: { data: '{"type":"height","height":40}' } });
    });
    expect(heightOf(webview)).toBe(MIN_BODY_HEIGHT);
    expect(onHeightChange).toHaveBeenCalledWith(MIN_BODY_HEIGHT);
  });
});

describe('SafeEmailWebView：主题自适应', () => {
  it('浅色用白瓷正文底 + 墨字', async () => {
    const { webview } = await renderBody();
    const html = String(webview.props.source.html);
    // 阅读正文一律纯实底（`reading`），不是卡片底。
    expect(html).toContain(`background:${light.reading}`);
    expect(html).toContain(`color:${light.text}`);
  });

  it('深色用暗底亮字，容器底色同步，不出现刺眼白块', async () => {
    const { webview } = await renderBody({}, DARK);
    const html = String(webview.props.source.html);
    expect(html).toContain(`background:${dark.reading}`);
    expect(html).toContain(`color:${dark.text}`);
    expect(html).not.toContain('background:#FFFFFF');
    expect(StyleSheet.flatten(webview.parent?.props.style as never)?.backgroundColor).toBe(dark.reading);
  });

  it('深色下邮件自带的近白底被改写', async () => {
    const { webview } = await renderBody({ html: '<table><tr><td bgcolor="#FFFFFF">x</td></tr></table>' }, DARK);
    expect(String(webview.props.source.html)).toContain(`bgcolor="${dark.reading}"`);
  });
});
