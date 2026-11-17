/**
 * Kiroween 原创轻量矢量装饰图形（react-native-svg）。
 *
 * 仅用于 `skin === 'kiroween'` 时的边缘装饰，全部为原创简单几何路径。
 */
import Svg, { Circle, Ellipse, G, Path, Rect } from 'react-native-svg';

import type { KiroweenDecorColors } from '../theme/tokens';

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
