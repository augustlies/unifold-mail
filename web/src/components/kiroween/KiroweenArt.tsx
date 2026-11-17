/**
 * Kiroween 手绘装饰（KW-01）：蝙蝠、幽灵、南瓜、蛛网，全部在本仓库手写的简单几何路径，
 * 不来自任何素材站。颜色只取 `styles/kiroween.css` 的 `--kw-*` 变量；一律 `aria-hidden`，不可聚焦。
 */
import type { SVGProps } from 'react'

export interface KiroweenArtProps {
  /** 宽度（px）；高度按各自 viewBox 比例算。 */
  size?: number
  className?: string
}

/** `--kw-<name>` 装饰色（其他 kiroween 组件共用）。 */
export const kwColor = (name: string) => `hsl(var(--kw-${name}))`
const color = kwColor

/** 装饰 SVG 的公共属性：宽高、`aria-hidden`、不可聚焦（其他 kiroween 组件共用）。 */
export function decorativeSvg(size: number, ratio: number, className?: string): SVGProps<SVGSVGElement> {
  return {
    width: size,
    height: Math.round(size * ratio),
    className,
    'aria-hidden': true,
    focusable: false,
    xmlns: 'http://www.w3.org/2000/svg',
  }
}

/** 展翅蝙蝠：两片扇贝形翅膀 + 椭圆身体 + 尖耳，眼睛是南瓜橙小点。 */
export function KiroweenBat({ size = 40, className }: KiroweenArtProps) {
  return (
    <svg viewBox="0 0 64 32" {...decorativeSvg(size, 0.5, className)}>
      <g fill={color('bat')}>
        <path d="M27 14C20 6 10 6 2 12c4 1 6 4 6 7 3-3 6-2 8 1 2-3 6-3 11 1z" />
        <path d="M37 14c7-8 17-8 25-2-4 1-6 4-6 7-3-3-6-2-8 1-2-3-6-3-11 1z" />
        <ellipse cx="32" cy="17" rx="5" ry="7" />
        <path d="M28.5 12 29.6 6l1.8 4.6zM35.5 12 34.4 6l-1.8 4.6z" />
      </g>
      <circle cx="30.4" cy="14.5" r="0.9" fill={color('pumpkin')} />
      <circle cx="33.6" cy="14.5" r="0.9" fill={color('pumpkin')} />
    </svg>
  )
}

/** 小幽灵：圆顶、波浪下摆、两只椭圆眼睛与一张「哦」形嘴。 */
export function KiroweenGhost({ size = 32, className }: KiroweenArtProps) {
  return (
    <svg viewBox="0 0 48 56" {...decorativeSvg(size, 56 / 48, className)}>
      <path
        d="M8 26C8 12 16 4 24 4s16 8 16 22v24l-5-5-5 6-6-6-6 6-5-6-5 5z"
        fill={color('ghost')}
        stroke={color('ghost-outline')}
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <g fill={color('ghost-eye')}>
        <ellipse cx="19" cy="24" rx="2.2" ry="3" />
        <ellipse cx="29" cy="24" rx="2.2" ry="3" />
        <ellipse cx="24" cy="33" rx="2.4" ry="3" />
      </g>
    </svg>
  )
}

/** 南瓜灯：三瓣椭圆叠出的南瓜、弯梗、三角眼与锯齿嘴。 */
export function KiroweenPumpkin({ size = 96, className }: KiroweenArtProps) {
  return (
    <svg viewBox="0 0 96 88" {...decorativeSvg(size, 88 / 96, className)}>
      <path d="M46 20c0-7 2-12 8-15l2 3c-4 2-6 6-5 12z" fill={color('pumpkin-stem')} />
      <ellipse cx="31" cy="54" rx="22" ry="29" fill={color('pumpkin-shade')} />
      <ellipse cx="65" cy="54" rx="22" ry="29" fill={color('pumpkin-shade')} />
      <ellipse cx="48" cy="54" rx="23" ry="31" fill={color('pumpkin')} />
      <g fill={color('pumpkin-face')}>
        <path d="M33 47l6-10 6 10zM51 47l6-10 6 10zM45.5 55 48 50.5l2.5 4.5z" />
        <path d="M29 61q19 17 38 0l-6 2-3 4-4-3-6 5-6-5-4 3-3-4z" />
      </g>
    </svg>
  )
}

/** 蛛网的径向丝角度（从角落向外扇开 90°）与同心丝半径。 */
const SPOKES = [0, 18, 36, 54, 72, 90]
const RINGS = [26, 50, 74, 98]

function point(radius: number, degrees: number): [number, number] {
  const rad = (degrees * Math.PI) / 180
  return [Number((radius * Math.cos(rad)).toFixed(2)), Number((radius * Math.sin(rad)).toFixed(2))]
}

/** 每圈同心丝在相邻径向丝之间向角落轻轻下垂（二次曲线控制点收到 0.86 倍半径）。 */
function ringPath(radius: number): string {
  const [x0, y0] = point(radius, SPOKES[0] ?? 0)
  let d = `M${x0} ${y0}`
  for (let i = 1; i < SPOKES.length; i += 1) {
    const mid = ((SPOKES[i - 1] ?? 0) + (SPOKES[i] ?? 0)) / 2
    const [cx, cy] = point(radius * 0.86, mid)
    const [x, y] = point(radius, SPOKES[i] ?? 0)
    d += ` Q${cx} ${cy} ${x} ${y}`
  }
  return d
}

export interface KiroweenSpiderwebProps extends KiroweenArtProps {
  /** 是否在网下挂一只小蜘蛛。 */
  spider?: boolean
}

/** 角落蛛网：从左上角扇开的四分之一圆网；放到别的角落时由外层用 CSS 翻转。 */
export function KiroweenSpiderweb({ size = 120, className, spider = false }: KiroweenSpiderwebProps) {
  return (
    <svg viewBox="0 0 120 120" {...decorativeSvg(size, 1, className)}>
      <g fill="none" stroke={color('web')} strokeWidth="1" strokeLinecap="round" opacity="0.75">
        {SPOKES.map((deg) => {
          const [x, y] = point(118, deg)
          return <line key={deg} x1="0" y1="0" x2={x} y2={y} />
        })}
        {RINGS.map((radius) => (
          <path key={radius} d={ringPath(radius)} />
        ))}
      </g>
      {spider ? (
        <g>
          <line x1="78" y1="40" x2="78" y2="82" stroke={color('web')} strokeWidth="0.8" />
          <g stroke={color('bat')} strokeWidth="1.2" strokeLinecap="round" fill="none">
            <path d="M75 85l-6-4M75 88l-7 0M75 91l-6 4M81 85l6-4M81 88l7 0M81 91l6 4" />
          </g>
          <ellipse cx="78" cy="88" rx="4" ry="5" fill={color('bat')} />
        </g>
      ) : null}
    </svg>
  )
}
