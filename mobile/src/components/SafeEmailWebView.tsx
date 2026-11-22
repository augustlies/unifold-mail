/**
 * 归一（Unifold）安卓安全邮件正文渲染器（M9-T07a）。
 *
 * 读信页与 AI 发信审批页共用：正文先过 `sanitizeEmailHtml`（白名单重建 + 一次性 nonce CSP），
 * 再交给 `react-native-webview`。WebView 本身被关到最小能力面——`originWhitelist` 只认
 * `about:blank`、禁止本地文件与跨源访问、`mixedContentMode="never"`、无 DOM 存储、无缓存、
 * 隐身模式；页面里任何跳转都被 `onShouldStartLoadWithRequest` 拦下，只有合法的
 * `https:`/`http:`/`mailto:` 交给系统浏览器/邮件应用打开，WebView 内永远不导航。
 *
 * 滚动交给外层统一处理（`scrollEnabled={false}`），高度由内置脚本按正文实际缩放后的尺寸通过 `postMessage` 上报后
 * 自适应；`textZoom` 取系统字体缩放倍数，配合正文的相对字号让邮件文字跟着系统设置变大。
 */
import { useCallback, useMemo, useState } from 'react';
import { Linking, PixelRatio, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { WebView } from 'react-native-webview';
import type { ShouldStartLoadRequest, WebViewMessageEvent } from 'react-native-webview/lib/WebViewTypes';

import { t } from '../i18n/mobileI18n';
import { sanitizeEmailHtml } from '../security/sanitizeEmailHtml';
import { useTheme } from '../theme/ThemeProvider';

/** 正文最小高度（dp）：首帧量出高度前先占位，避免列表跳动。 */
export const MIN_BODY_HEIGHT = 120;
/** 外部打开的白名单协议。 */
const EXTERNAL_URL = /^(https?:\/\/|mailto:)/i;

export interface SafeEmailWebViewProps {
  /** 未信任的邮件 HTML 正文（内部消毒后才交给 WebView）。 */
  html: string;
  /** 没有 HTML 正文时的纯文本兜底。 */
  plainText?: string;
  /** 读屏标签，缺省「邮件正文」。 */
  title?: string;
  testID?: string;
  style?: StyleProp<ViewStyle>;
  /** 高度变化回调（外层要提前预留空间时用）。 */
  onHeightChange?: (height: number) => void;
}

/** 安全邮件正文：消毒后的 HTML + 最小能力 WebView + 高度自适应。 */
export function SafeEmailWebView({
  html, plainText, title, testID = 'safe-email-webview', style, onHeightChange,
}: SafeEmailWebViewProps) {
  const { colors, scheme } = useTheme();
  const [height, setHeight] = useState(MIN_BODY_HEIGHT);

  // 只用一个 memo：主题、正文或兜底文本变了才重新消毒（每次都会换新 nonce）。
  const sanitized = useMemo(
    () =>
      sanitizeEmailHtml(html, {
        scheme: scheme === 'dark' ? 'dark' : 'light',
        plainText,
        palette: {
          // 阅读正文一律纯实底（reading），零透明零纹理。
          background: colors.reading, surface: colors.reading, text: colors.text,
          link: colors.accent, muted: colors.textMuted, border: colors.outline,
        },
      }),
    [html, plainText, scheme, colors],
  );

  const onMessage = useCallback(
    (event: WebViewMessageEvent) => {
      let measured = 0;
      try {
        const data = JSON.parse(event.nativeEvent.data) as { type?: string; height?: number };
        if (data.type === 'height' && typeof data.height === 'number' && Number.isFinite(data.height)) {
          measured = Math.ceil(data.height);
        }
      } catch {
        return; // 非 JSON 消息一律忽略
      }
      if (measured <= 0) return;
      const next = Math.max(MIN_BODY_HEIGHT, measured);
      setHeight(next);
      onHeightChange?.(next);
    },
    [onHeightChange],
  );

  const onShouldStartLoad = useCallback((request: ShouldStartLoadRequest) => {
    const url = request.url ?? '';
    if (url === 'about:blank') return true; // 首帧文档本身
    if (EXTERNAL_URL.test(url)) void Linking.openURL(url).catch(() => {});
    return false; // 其余一律不导航
  }, []);

  return (
    <View style={[styles.root, { backgroundColor: sanitized.palette.background }, style]}>
      <WebView
        testID={testID}
        source={{ html: sanitized.html, baseUrl: 'about:blank' }}
        originWhitelist={['about:blank']}
        allowFileAccess={false}
        allowUniversalAccessFromFileURLs={false}
        mixedContentMode="never"
        scrollEnabled={false}
        overScrollMode="never"
        setSupportMultipleWindows={false}
        domStorageEnabled={false}
        incognito
        javaScriptEnabled
        textZoom={Math.round(PixelRatio.getFontScale() * 100)}
        onMessage={onMessage}
        onShouldStartLoadWithRequest={onShouldStartLoad}
        style={[styles.webview, { height }]}
        accessibilityLabel={title ?? t('mail.reader.bodyTitle')}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { overflow: 'hidden' },
  webview: { backgroundColor: 'transparent' },
});
