/**
 * Kiroween 夜景手绘 SVG（KW-03）：月亮、墓园剪影、墓碑、坩埚、吊丝蜘蛛。
 * 全部是本仓库手写的简单几何路径；颜色只取 `--kw-*` 变量，一律 `aria-hidden`、不可聚焦。
 */
import type { CSSProperties } from 'react'
import { decorativeSvg, kwColor as color, type KiroweenArtProps } from './KiroweenArt'

/** 满月：浅色圆盘 + 描边 + 三个陨坑；描边色（`--kw-moon-edge`）保证浅色羊皮纸上也看得出轮廓。 */
export function KiroweenMoon({ size = 64, className }: KiroweenArtProps) {
  return (
    <svg viewBox="0 0 64 64" {...decorativeSvg(size, 1, className)}>
      <circle cx="32" cy="32" r="27" fill={color('moon')} stroke={color('moon-edge')} strokeWidth="1.5" />
      <g fill={color('moon-edge')} opacity="0.22">
        <circle cx="23" cy="25" r="5.5" />
        <circle cx="39" cy="40" r="7" />
        <circle cx="41" cy="20" r="3" />
        <circle cx="24" cy="43" r="2.5" />
      </g>
    </svg>
  )
}

/** 拱顶墓碑：刻三道铭文线，碑脚两丛草。 */
export function KiroweenTombstone({ size = 64, className }: KiroweenArtProps) {
  return (
    <svg viewBox="0 0 64 72" {...decorativeSvg(size, 72 / 64, className)}>
      <path d="M14 66V30a18 18 0 0 1 36 0v36z" fill={color('grave')} />
      <g stroke={color('ghost')} strokeWidth="2" strokeLinecap="round" opacity="0.85">
        <path d="M26 32h12M24 40h16M27 48h10" />
      </g>
      <path d="M6 70h52" stroke={color('grave')} strokeWidth="3" strokeLinecap="round" />
      <g fill={color('pumpkin-stem')}>
        <path d="M10 69l2-7 1.5 5 2-6 1.5 8zM46 69l2-6 1.5 4 2-7 1.5 9z" />
      </g>
    </svg>
  )
}

/** 坩埚：三脚、圆肚、绿色魔药与两颗气泡，下面一簇南瓜色火苗。 */
export function KiroweenCauldron({ size = 72, className }: KiroweenArtProps) {
  return (
    <svg viewBox="0 0 80 76" {...decorativeSvg(size, 76 / 80, className)}>
      <g fill="none" stroke={color('pumpkin-stem')} strokeWidth="2">
        <circle cx="34" cy="12" r="4" />
        <circle cx="47" cy="6" r="2.5" />
      </g>
      <path d="M12 30h56c0 20-12 34-28 34S12 50 12 30z" fill={color('bat')} />
      <path d="M22 64l-4 8M58 64l4 8M40 66v8" stroke={color('bat')} strokeWidth="3" strokeLinecap="round" />
      <ellipse cx="40" cy="28" rx="30" ry="6" fill={color('grave')} />
      <ellipse cx="40" cy="27.5" rx="24" ry="3.6" fill={color('pumpkin-stem')} />
      <path d="M33 74c-3-5 2-7 1-11 4 3 4 6 6 2 2 4 4 5 1 9z" fill={color('pumpkin')} />
    </svg>
  )
}

/** 墓园剪影：起伏的坡地、几块墓碑、一棵枯树和一段尖头栅栏，单色 `--kw-grave`。宽按 viewBox 400×90。 */
export function KiroweenGraveyard({ size = 400, className }: KiroweenArtProps) {
  return (
    <svg viewBox="0 0 400 90" preserveAspectRatio="xMidYMax meet" {...decorativeSvg(size, 90 / 400, className)}>
      <g fill={color('grave')}>
        <path d="M0 90V70q60-16 120-6t130-4q80-14 150 2v28z" />
        <path d="M40 72V52a10 10 0 0 1 20 0v20z" />
        <path d="M92 70V58h-6v-6h6v-6h6v6h6v6h-6v12z" />
        <path d="M150 68V48q9-10 18 0v20z" />
        <path d="M270 66V54a8 8 0 0 1 16 0v12z" />
        <path d="M330 70V50h16v20z" />
      </g>
      <g fill="none" stroke={color('grave')} strokeLinecap="round">
        <path d="M214 66V24M214 40l-14-10M214 32l12-12M226 20l6-2M200 30l-6-8M214 50l10-6" strokeWidth="3.5" />
        <path d="M352 72V56M362 72V54M372 72V56M382 72V54M392 72V56M348 62h48" strokeWidth="2.5" />
      </g>
      <path d="M350 56l2-5 2 5zM360 54l2-5 2 5zM370 56l2-5 2 5zM380 54l2-5 2 5zM390 56l2-5 2 5z" fill={color('grave')} />
    </svg>
  )
}

export interface KiroweenDanglingSpiderProps {
  /** 丝的长度（px）。 */
  length?: number
  className?: string
}

/** 吊在丝上的小蜘蛛：身体组 `.kw-dangle` 上下轻晃，丝 `.kw-dangle-thread` 同步伸缩，两者不会脱开。 */
export function KiroweenDanglingSpider({ length = 28, className }: KiroweenDanglingSpiderProps) {
  const top = length
  // 身体下移 6px 时丝要同步拉长 (L+6)/L 倍，才不会和蜘蛛脱开。
  const stretch = { '--kw-thread-stretch': ((length + 6) / length).toFixed(3) } as CSSProperties
  return (
    <svg viewBox={`0 0 20 ${length + 24}`} {...decorativeSvg(20, (length + 24) / 20, className)} overflow="visible">
      <line className="kw-dangle-thread" style={stretch} x1="10" y1="0" x2="10" y2={top} stroke={color('web')} strokeWidth="0.8" />
      <g className="kw-dangle">
        <g stroke={color('bat')} strokeWidth="1.2" strokeLinecap="round" fill="none">
          <path d={`M7 ${top + 4}l-6-4M7 ${top + 7}h-7M7 ${top + 10}l-6 4M13 ${top + 4}l6-4M13 ${top + 7}h7M13 ${top + 10}l6 4`} />
        </g>
        <ellipse cx="10" cy={top + 7} rx="4" ry="5" fill={color('bat')} />
        <circle cx="8.6" cy={top + 5.4} r="0.8" fill={color('pumpkin')} />
        <circle cx="11.4" cy={top + 5.4} r="0.8" fill={color('pumpkin')} />
      </g>
    </svg>
  )
}
