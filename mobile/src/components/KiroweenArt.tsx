/**
 * Kiroween 原创轻量矢量装饰图形与主题化小部件（react-native-svg / View）。
 *
 * 全部只在 `skin === 'kiroween'` 时出节点：白瓷下要么返回 `null`，要么原样渲染调用方给的
 * `fallback`，即「Porcelain 零装饰节点」。装饰不进无障碍树（`accessible={false}` +
 * `importantForAccessibility="no-hide-descendants"`）、不拦触摸（`pointerEvents="none"`），
 * 动画在系统「减少动画」开启时停动；矮屏（<660dp）、横屏与 1.3 倍字号下只缩尺寸，不压正文。
 */
import { useEffect, useRef, type ReactNode } from 'react';
import { ActivityIndicator, Animated, Easing, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Archive, FileText, Folder as FolderIcon, Inbox, Send, ShieldAlert, Star, Trash2, type LucideIcon } from 'lucide-react-native';
import Svg, { Circle, Ellipse, G, Path, Rect } from 'react-native-svg';

import { useTheme } from '../theme/ThemeProvider';
import { kiroweenDecor, radius, space, type KiroweenDecorColors } from '../theme/tokens';
import { tabularNums, typeScale } from '../theme/typography';

export interface ArtProps {
  size?: number;
  colors: KiroweenDecorColors;
}

/** 弯月：两圆相减感路径。 */
export function MoonArt({ size = 48, colors }: ArtProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 48 48" fill="none">
      <Path
        d="M31 8C21.6 8 14 15.6 14 25C14 34.4 21.6 42 31 42C34.2 42 37.2 41.1 39.7 39.5C32.4 38.8 26.7 32.6 26.7 25C26.7 17.4 32.4 11.2 39.7 10.5C37.2 8.9 34.2 8 31 8Z"
        fill={colors.moon}
      />
      <Circle cx="36" cy="14" r="1.8" fill={colors.moon} opacity={0.75} />
      <Circle cx="11" cy="16" r="1.2" fill={colors.moon} opacity={0.6} />
    </Svg>
  );
}

/** 蝙蝠：对称展开双翼的剪影。 */
export function BatArt({ size = 44, colors }: ArtProps) {
  const height = Math.round(size * 0.55);
  return (
    <Svg width={size} height={height} viewBox="0 0 48 26" fill="none">
      <Path
        d="M24 10C21.5 10 19.5 11.8 18 13C14 9 8 7 2 10C5 13 6 16 4 19C9 17 13 18 16 21C18.5 18.5 21.5 18 24 22C26.5 18 29.5 18.5 32 21C35 18 39 17 44 19C42 16 43 13 46 10C40 7 34 9 30 13C28.5 11.8 26.5 10 24 10Z"
        fill={colors.bat}
      />
      <Path d="M21 10L20 5L23 8.5L25 8.5L28 5L27 10Z" fill={colors.bat} />
    </Svg>
  );
}

/** 南瓜：三瓣椭圆 + 瓜蒂。 */
export function PumpkinArt({ size = 44, colors }: ArtProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 48 48" fill="none">
      <Path d="M22 13C22 9 25 7 28 7C27 10 26 12 26 14H22V13Z" fill={colors.pumpkinStem} />
      <Ellipse cx="15" cy="28" rx="9" ry="12" fill={colors.pumpkinShade} />
      <Ellipse cx="33" cy="28" rx="9" ry="12" fill={colors.pumpkinShade} />
      <Ellipse cx="24" cy="28" rx="10" ry="13" fill={colors.pumpkin} />
      <Path d="M18 23L21 26L17 27Z" fill={colors.bat} opacity={0.85} />
      <Path d="M30 23L27 26L31 27Z" fill={colors.bat} opacity={0.85} />
      <Path d="M19 32Q24 36 29 32" stroke={colors.bat} strokeWidth="2" strokeLinecap="round" opacity={0.85} />
    </Svg>
  );
}

/** 小幽灵：圆顶波浪下摆。 */
export function GhostArt({ size = 40, colors }: ArtProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 40 40" fill="none">
      <Path
        d="M20 5C12.8 5 8 10.4 8 18V34L12.5 30.5L16.5 34L20 30.5L23.5 34L27.5 30.5L32 34V18C32 10.4 27.2 5 20 5Z"
        fill={colors.ghost}
      />
      <Circle cx="16" cy="17" r="2" fill={colors.bat} />
      <Circle cx="24" cy="17" r="2" fill={colors.bat} />
    </Svg>
  );
}

/** 角落蛛网：射线 + 弧线。 */
export function CobwebArt({ size = 64, colors }: ArtProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 64 64" fill="none">
      <G stroke={colors.witch} strokeWidth="1.2" opacity={0.45}>
        <Path d="M0 0L60 12" />
        <Path d="M0 0L48 48" />
        <Path d="M0 0L12 60" />
        <Path d="M20 4Q16 16 4 20" />
        <Path d="M38 7.5Q30 30 7.5 38" />
        <Path d="M54 11Q42 42 11 54" />
      </G>
    </Svg>
  );
}

/** 小墓碑与薄雾：用于底部角落点缀。 */
export function TombstoneArt({ size = 44, colors }: ArtProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 44 44" fill="none">
      <Path d="M12 36V20C12 14.5 16.5 10 22 10C27.5 10 32 14.5 32 20V36H12Z" fill={colors.bat} opacity={0.75} />
      <Rect x="9" y="35" width="26" height="4" rx="2" fill={colors.witch} opacity={0.6} />
      <Path d="M22 16V26M18 20H26" stroke={colors.moon} strokeWidth="1.8" strokeLinecap="round" opacity={0.75} />
    </Svg>
  );
}

/** 坩埚：锅体 + 三脚 + 冒泡蒸汽（草稿文件夹用）。 */
function CauldronArt({ size = 22, colors }: ArtProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 32 32" fill="none">
      <Path d="M5 14H27C27 22.3 21.8 27 16 27C10.2 27 5 22.3 5 14Z" fill={colors.pumpkinShade} opacity={0.9} />
      <Path d="M3.5 12.5H28.5" stroke={colors.bat} strokeWidth={2.2} strokeLinecap="round" />
      <Path d="M8.5 27L7 30M16 27.5V30.5M23.5 27L25 30" stroke={colors.bat} strokeWidth={1.8} strokeLinecap="round" />
      <Circle cx="12" cy="8.5" r="1.7" fill={colors.witch} opacity={0.7} />
    </Svg>
  );
}

const FLOAT_DISTANCE = 5;
const FLOAT_DURATION_MS = 2600;
/** 夜空横幅的三层暮色（上深下浅，用三层色带代替渐变，不引第三方渐变库）。 */
const SKY_BANDS = [0.24, 0.14, 0.06] as const;
/** 横幅星点：viewBox 100×30 上的坐标。 */
const STAR_DOTS = [
  { x: 7, y: 7, r: 0.6, o: 0.9 },
  { x: 16, y: 13, r: 0.9, o: 0.55 },
  { x: 24, y: 5, r: 0.5, o: 0.8 },
  { x: 52, y: 9, r: 0.7, o: 0.7 },
] as const;
const FOLDER_ICONS: Record<string, LucideIcon> = {
  inbox: Inbox, sent: Send, drafts: FileText, starred: Star, archive: Archive, junk: ShieldAlert, trash: Trash2,
};

/** 上下漂浮：返回 `0 → -distance` 的动画值；非 Kiroween 或停动时恒为 0。 */
function useFloat(active: boolean, reduceMotion: boolean, distance = FLOAT_DISTANCE, duration = FLOAT_DURATION_MS) {
  const value = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!active || reduceMotion) {
      value.setValue(0);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(value, { toValue: 1, duration, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
        Animated.timing(value, { toValue: 0, duration, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [active, reduceMotion, duration, value]);
  return value.interpolate({ inputRange: [0, 1], outputRange: [0, reduceMotion ? 0 : -distance] });
}

/** 角色 → 原创图形；没有对应图形的角色（收件箱/归档/自定义）返回 `null` 走 lucide。 */
function folderGlyph(role: string, size: number, decor: KiroweenDecorColors): ReactNode {
  switch (role) {
    case 'trash':
      return <TombstoneArt size={size} colors={decor} />;
    case 'drafts':
      return <CauldronArt size={size} colors={decor} />;
    case 'junk':
      return <GhostArt size={size} colors={decor} />;
    case 'sent':
      return <BatArt size={size + 4} colors={decor} />;
    case 'starred':
      return <PumpkinArt size={size} colors={decor} />;
    default:
      return null;
  }
}

/**
 * 首页顶部夜空横幅：三层暮色 + 星点 + 上浮的月亮与蝙蝠 + 右上角蛛网。
 * 高度固定、由宿主的列表头包着，故不会盖住正文；矮屏与横屏自动缩小。
 */
export function KiroweenHomeBanner({ testID = 'kiroween-home-banner' }: { testID?: string }) {
  const { skin = 'porcelain', scheme = 'light', reduceMotion = false, colors } = useTheme();
  const { width, height } = useWindowDimensions();
  const float = useFloat(skin === 'kiroween', reduceMotion, 4, 3200);
  if (skin !== 'kiroween') return null;
  const decor = kiroweenDecor[scheme];
  const compact = height < 660 || width > height;
  const bannerHeight = compact ? 54 : 80;
  return (
    <View
      testID={testID}
      pointerEvents="none"
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      style={[styles.banner, { height: bannerHeight, borderColor: colors.rim }]}
    >
      {SKY_BANDS.map((opacity, index) => (
        <View
          key={opacity}
          style={[styles.skyBand, { top: (bannerHeight / 3) * index, height: bannerHeight / 3 + 1, backgroundColor: decor.witch, opacity: scheme === 'dark' ? opacity * 1.5 : opacity }]}
        />
      ))}
      <Svg viewBox="0 0 100 30" width="100%" height="100%" preserveAspectRatio="none" style={StyleSheet.absoluteFill}>
        {STAR_DOTS.map((star) => (
          <Circle key={`${star.x}-${star.y}`} cx={star.x} cy={star.y} r={star.r} fill={decor.moon} opacity={star.o} />
        ))}
      </Svg>
      <View style={[styles.cornerWeb, styles.mirrored]}>
        <CobwebArt size={compact ? 38 : 54} colors={decor} />
      </View>
      <View style={styles.bannerMoon}>
        <Animated.View style={{ transform: [{ translateY: float }] }}>
          <MoonArt size={compact ? 30 : 44} colors={decor} />
        </Animated.View>
      </View>
      <Animated.View style={[styles.bannerBat, { transform: [{ translateY: float }] }]}>
        <BatArt size={compact ? 22 : 30} colors={decor} />
      </Animated.View>
    </View>
  );
}

export interface KiroweenUnreadMarkProps {
  /** 未读数；≤0 时不出节点（调用方不必再判空）。 */
  count: number;
  testID?: string;
}

/** 未读标记：Kiroween 下是小南瓜 + 计数，白瓷下只有计数（同一 `testID`，读屏文案不变）。 */
export function KiroweenUnreadMark({ count, testID }: KiroweenUnreadMarkProps) {
  const { skin = 'porcelain', scheme = 'light', colors } = useTheme();
  if (count <= 0) return null;
  return (
    <View style={styles.unreadMark}>
      {skin === 'kiroween' ? (
        <View testID={testID ? `${testID}-pumpkin` : undefined} accessible={false} importantForAccessibility="no-hide-descendants">
          <PumpkinArt size={20} colors={kiroweenDecor[scheme]} />
        </View>
      ) : null}
      <Text testID={testID} style={[typeScale.labelMedium, tabularNums, { color: colors.accent }]}>
        {count}
      </Text>
    </View>
  );
}

export interface KiroweenFolderIconProps {
  role: string;
  size?: number;
  testID?: string;
}

/** 文件夹图标：Kiroween 下换成墓碑/坩埚/幽灵/蝙蝠/南瓜，白瓷下仍是 lucide 线性图标。 */
export function KiroweenFolderIcon({ role, size = 18, testID }: KiroweenFolderIconProps) {
  const { skin = 'porcelain', scheme = 'light', colors } = useTheme();
  if (skin === 'kiroween') {
    const glyph = folderGlyph(role, size + 4, kiroweenDecor[scheme]);
    if (glyph) {
      return (
        <View testID={testID} accessible={false} importantForAccessibility="no-hide-descendants">
          {glyph}
        </View>
      );
    }
  }
  const Icon = FOLDER_ICONS[role] ?? FolderIcon;
  return <Icon size={size} color={colors.textMuted} />;
}

export interface KiroweenEmptyArtProps {
  /** `ghost` 小幽灵；`tombstone` 墓碑。 */
  kind?: 'ghost' | 'tombstone';
  size?: number;
  /** 白瓷下原样渲染的图标（调用方自己的 lucide 图标），保证白瓷零装饰节点。 */
  fallback: ReactNode;
}

/** 空状态插画：Kiroween 下是幽灵或墓碑，白瓷下原样渲染 `fallback`。 */
export function KiroweenEmptyArt({ kind = 'ghost', size = 44, fallback }: KiroweenEmptyArtProps) {
  const { skin = 'porcelain', scheme = 'light', reduceMotion = false } = useTheme();
  const bob = useFloat(skin === 'kiroween' && kind === 'ghost', reduceMotion, 3, 3400);
  if (skin !== 'kiroween') return <>{fallback}</>;
  const decor = kiroweenDecor[scheme];
  const art = kind === 'ghost' ? <GhostArt size={size} colors={decor} /> : <TombstoneArt size={size} colors={decor} />;
  return <Animated.View style={{ transform: [{ translateY: kind === 'ghost' ? bob : 0 }] }}>{art}</Animated.View>;
}

export interface KiroweenLoadingArtProps {
  size?: number;
  /** `bat` 扇翅小蝙蝠（首屏加载）；`pumpkin` 呼吸南瓜（翻页加载）。 */
  art?: 'bat' | 'pumpkin';
  testID?: string;
}

/** 加载/刷新动效：Kiroween 下是上下扇动的蝙蝠或南瓜，白瓷下退回原来的转圈指示器。 */
export function KiroweenLoadingArt({ size = 26, art = 'bat', testID = 'kiroween-loading' }: KiroweenLoadingArtProps) {
  const { skin = 'porcelain', scheme = 'light', reduceMotion = false, colors } = useTheme();
  const bob = useFloat(skin === 'kiroween', reduceMotion, 3, 620);
  if (skin !== 'kiroween') return <ActivityIndicator testID={`${testID}-spinner`} color={colors.accent} />;
  const decor = kiroweenDecor[scheme];
  return (
    <Animated.View
      testID={testID}
      pointerEvents="none"
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      style={{ transform: [{ translateY: bob }] }}
    >
      {art === 'pumpkin' ? <PumpkinArt size={size} colors={decor} /> : <BatArt size={size + 8} colors={decor} />}
    </Animated.View>
  );
}

/**
 * 读信顶栏点缀：右上角蛛网 + 挂在状态栏空白区的小蝙蝠。状态栏（顶栏上边距）不足 18dp
 * 或窗口 <320dp 时整层不出节点——宁可不画，也不压标题与按钮。
 */
export function KiroweenThreadAccent({ testID = 'kiroween-thread-accent' }: { testID?: string }) {
  const { skin = 'porcelain', scheme = 'light', reduceMotion = false } = useTheme();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const float = useFloat(skin === 'kiroween', reduceMotion, 2, 3000);
  if (skin !== 'kiroween' || insets.top < 18 || width < 320) return null;
  const decor = kiroweenDecor[scheme];
  return (
    <View
      testID={testID}
      pointerEvents="none"
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      style={[StyleSheet.absoluteFill, styles.threadAccent]}
    >
      <View style={[styles.cornerWeb, styles.mirrored]}>
        <CobwebArt size={Math.min(40, Math.round(insets.top * 1.6))} colors={decor} />
      </View>
      <Animated.View style={[styles.threadBat, { transform: [{ translateY: float }] }]}>
        <BatArt size={14} colors={decor} />
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: { position: 'relative', borderRadius: radius.card, borderWidth: 1, overflow: 'hidden', marginBottom: space.md },
  skyBand: { position: 'absolute', left: 0, right: 0 },
  cornerWeb: { position: 'absolute', top: 0, right: 0 },
  mirrored: { transform: [{ scaleX: -1 }] },
  bannerMoon: { position: 'absolute', right: space.lg, top: 0, bottom: 0, justifyContent: 'center' },
  bannerBat: { position: 'absolute', left: '34%', bottom: space.md },
  unreadMark: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  threadAccent: { overflow: 'hidden' },
  threadBat: { position: 'absolute', top: space.xs, left: '34%' },
});
