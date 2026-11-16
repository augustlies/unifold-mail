/**
 * 归一品牌标志（F1 三信封）与「我的邮箱」服务商图标。
 * 图形按 `docs/design/web/logo.svg` 与 `TOKENS.md` 手绘成内联 SVG：赭红信封在后、
 * 鼠尾草信封在前、赭黄折线、墨蓝信封盖压顶；深色主题把信封盖提亮为 `#8A84C6`。
 * 服务商图标只用于自己的邮箱，按域名识别 Gmail / QQ / 163 / 126 / yeah / 校园邮箱，
 * 未知域名回退首字母圆形头像；全部内联，不外链、不用位图。
 */
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, ClipPath, Defs, Ellipse, G, Path, Rect, Text as SvgText } from 'react-native-svg';

import { useTheme } from '../theme/ThemeProvider';
import { typeScale } from '../theme/typography';

const LOGO_VIEW_BOX = '440 440 1050 1050';

export interface BrandMarkProps {
  size?: number;
  accessibilityLabel?: string;
}

export function BrandMark({ size = 28, accessibilityLabel = '归一' }: BrandMarkProps) {
  const { colors, scheme } = useTheme();
  const flap = colors.brandInk;
  const redClip = `f1-red-${scheme}`;
  const sageClip = `f1-sage-${scheme}`;
  return (
    <Svg width={size} height={size} viewBox={LOGO_VIEW_BOX} accessibilityRole="image" accessibilityLabel={accessibilityLabel}>
      <Defs><ClipPath id={redClip}><Rect x={458} y={650} width={942} height={630} rx={46} /></ClipPath><ClipPath id={sageClip}><Rect x={530} y={650} width={942} height={702} rx={46} /></ClipPath></Defs>
      <Rect x={458} y={650} width={942} height={630} rx={46} fill="#C8643F" fillOpacity={0.88} />
      <Rect x={530} y={650} width={942} height={702} rx={46} fill="#9DB394" fillOpacity={0.88} />
      <G clipPath={`url(#${sageClip})`} fill="none" stroke="#EAB068" strokeWidth={54} strokeLinecap="round" strokeLinejoin="round" strokeOpacity={0.9}><Path d="M548 664 L948 1040 Q1010 1096 1072 1040 L1458 664" /><Path d="M545 1340 L840 980 M1460 1340 L1135 975" /></G>
      <G clipPath={`url(#${redClip})`} fill="none" stroke="#B4533A" strokeWidth={54} strokeLinecap="round" strokeLinejoin="round" strokeOpacity={0.72}><Path d="M472 664 L864 1040 Q925 1096 986 1040 L1386 664" /><Path d="M470 1270 L760 950" /></G>
      <Path d="M530 628 Q530 580 578 580 H1352 Q1400 580 1400 628 V640 L1046 934 Q965 1000 884 934 L530 640 Z" fill={flap} fillOpacity={0.97} />
    </Svg>
  );
}
export type MailProvider = 'gmail' | 'qq' | '163' | '126' | 'yeah' | 'edu';

const PROVIDER_LABELS: Record<MailProvider, string> = {
  gmail: 'Gmail', qq: 'QQ 邮箱', '163': '网易 163 邮箱', '126': '网易 126 邮箱', yeah: 'yeah.net 邮箱', edu: '校园邮箱',
};

/** 按邮箱域名识别服务商（不区分大小写）；无 `@` 或未知域名回 `null`。 */
export function providerForEmail(email: string): MailProvider | null {
  const at = email.lastIndexOf('@');
  if (at < 0) return null;
  const domain = email.slice(at + 1).trim().toLowerCase();
  if (domain === 'gmail.com' || domain === 'googlemail.com') return 'gmail';
  if (domain === 'qq.com' || domain === 'vip.qq.com' || domain === 'foxmail.com') return 'qq';
  if (domain === '163.com' || domain === 'vip.163.com') return '163';
  if (domain === '126.com') return '126';
  if (domain === 'yeah.net') return 'yeah';
  if (domain.endsWith('.edu.cn') || domain.endsWith('.edu')) return 'edu';
  return null;
}

function ProviderGlyph({ provider, size }: { provider: MailProvider; size: number }) {
  const box = { width: size, height: size };
  switch (provider) {
    case 'gmail':
      return (
        <Svg viewBox="0 0 24 24" {...box}>
          <Path d="M4 8.3v9.2a1 1 0 0 0 1 1h2.6v-8.1z" fill="#4285F4" /><Path d="M16.4 10.4v8.1H19a1 1 0 0 0 1-1V8.3z" fill="#34A853" />
          <Path d="M7.6 10.4 12 13.7l4.4-3.3V7.5L12 10.8 7.6 7.5z" fill="#EA4335" />
          <Path d="M4 8.3c0-1.5 1.7-2.3 2.9-1.4l.7.6v2.9z" fill="#C5221F" /><Path d="m16.4 7.5.7-.6c1.2-.9 2.9-.1 2.9 1.4l-3.6 2.1z" fill="#FBBC04" />
        </Svg>
      );
    case 'qq':
      return (
        <Svg viewBox="0 0 24 24" {...box}>
          <Ellipse cx={12} cy={12.6} rx={6} ry={7.6} fill="#1A1816" /><Ellipse cx={12} cy={15} rx={3.9} ry={4.9} fill="#FFFFFF" />
          <Path d="M7.4 12.6c3 1.4 6.2 1.4 9.2 0l-.5 1.8c-2.7 1.1-5.5 1.1-8.2 0z" fill="#E8382F" />
          <Circle cx={10.3} cy={9.3} r={1.15} fill="#FFFFFF" /><Circle cx={13.7} cy={9.3} r={1.15} fill="#FFFFFF" />
          <Circle cx={10.5} cy={9.4} r={0.55} fill="#1A1816" /><Circle cx={13.5} cy={9.4} r={0.55} fill="#1A1816" />
          <Ellipse cx={12} cy={11.3} rx={1.5} ry={0.85} fill="#F5B000" />
          <Ellipse cx={9.2} cy={20.4} rx={2.2} ry={0.95} fill="#F5B000" /><Ellipse cx={14.8} cy={20.4} rx={2.2} ry={0.95} fill="#F5B000" />
        </Svg>
      );
    case '163':
    case '126':
    case 'yeah': {
      const label = provider === 'yeah' ? 'yeah' : provider;
      return (
        <Svg viewBox="0 0 24 24" {...box}>
          <Rect x={2.5} y={5.5} width={19} height={13} rx={2.6} fill="#D7282F" />
          <SvgText x={12} y={14.75} textAnchor="middle" fontFamily="sans-serif" fontSize={label.length <= 3 ? 7.6 : 6} fontWeight="700" fill="#FFFFFF" letterSpacing={0.2}>{label}</SvgText>
        </Svg>
      );
    }
    case 'edu':
      return (
        <Svg viewBox="0 0 24 24" {...box}>
          <Path d="M12 2.8 19.2 5.4v5.8c0 4.7-3.1 8-7.2 9.8-4.1-1.8-7.2-5.1-7.2-9.8V5.4z" fill="#5B7757" />
          <Path d="M12 7.6 17 9.9l-5 2.3-5-2.3z" fill="#FFFCF8" />
          <Path d="M9.2 11.2v2.6c1.8 1.1 3.8 1.1 5.6 0v-2.6" fill="none" stroke="#FFFCF8" strokeWidth={1.1} strokeLinejoin="round" /><Path d="M16.4 10.2v3.4" stroke="#E7AE62" strokeWidth={1} strokeLinecap="round" />
        </Svg>
      );
  }
}
export type ProviderAvatarSize = 24 | 28 | 32;

export interface ProviderAvatarProps {
  email: string;
  size?: ProviderAvatarSize;
  accessibilityLabel?: string;
}
export function ProviderAvatar({ email, size = 28, accessibilityLabel }: ProviderAvatarProps) {
  const { colors } = useTheme();
  const provider = providerForEmail(email);
  const glyph = size <= 24 ? 16 : size <= 28 ? 18 : 20;
  const at = email.lastIndexOf('@');
  const domain = at < 0 ? email.trim() : email.slice(at + 1).trim();
  const local = at < 0 ? email.trim() : email.slice(0, at);
  const label = accessibilityLabel ?? (provider ? PROVIDER_LABELS[provider] : domain);
  const initial = (Array.from(local.trim())[0] ?? '?').toUpperCase();
  return (
    <View
      accessibilityRole="image"
      accessibilityLabel={label}
      style={[styles.tile, { width: size, height: size, borderRadius: size / 2, backgroundColor: colors.logoTile, borderColor: colors.outline }]}
    >
      {provider ? <ProviderGlyph provider={provider} size={glyph} /> : (
        <Text style={[typeScale.labelMedium, { color: colors.text, fontSize: Math.round(glyph * 0.72) }]}>{initial}</Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({ tile: { alignItems: 'center', justifyContent: 'center', borderWidth: 1, overflow: 'hidden' } });
