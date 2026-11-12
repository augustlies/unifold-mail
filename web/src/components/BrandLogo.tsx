import { useId } from 'react'

export interface BrandLogoProps {
  /** 图形边长（px），设计稿侧栏 28。 */
  size?: number
  /** 图形后接衬线字标「归一」（16px/700）。 */
  withWordmark?: boolean
}

/**
 * 品牌 logo（F1）：三只叠在一起的半透明信封，图形与颜色照抄 `docs/design/web/logo.svg`。
 * 只有最上面的信封盖用 `--brand-ink`（暗色自动变 #8A84C6），其余颜色固定；
 * 不加底板、描边或阴影（TOKENS.md「Logo（F1）」）。
 */
export function BrandLogo({ size = 28, withWordmark = false }: BrandLogoProps) {
  // 同一页面可能挂多个 logo，clipPath 的 id 必须唯一，否则后挂的会覆盖前一个的裁剪区。
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '')

  return (
    <span className="inline-flex items-center gap-2">
      <svg width={size} height={size} viewBox="440 440 1050 1050" role="img" aria-label="归一" className="block shrink-0">
        <defs>
          <clipPath id={`f1-red-${uid}`}>
            <rect x="458" y="650" width="942" height="630" rx="46" />
          </clipPath>
          <clipPath id={`f1-sage-${uid}`}>
            <rect x="530" y="650" width="942" height="702" rx="46" />
          </clipPath>
        </defs>
        <g style={{ isolation: 'isolate' }}>
          {/* 赭红信封（左后） */}
          <rect x="458" y="650" width="942" height="630" rx="46" fill="#C8643F" fillOpacity=".88" />
          {/* 鼠尾草信封（右前） */}
          <rect x="530" y="650" width="942" height="702" rx="46" fill="#9DB394" fillOpacity=".88" />
          {/* 鼠尾草信封的赭黄折线 */}
          <g
            clipPath={`url(#f1-sage-${uid})`}
            fill="none"
            stroke="#EAB068"
            strokeWidth="54"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeOpacity=".9"
          >
            <path d="M548 664 L948 1040 Q1010 1096 1072 1040 L1458 664" />
            <path d="M545 1340 L840 980 M1460 1340 L1135 975" />
          </g>
          {/* 赭红信封的折线 */}
          <g
            clipPath={`url(#f1-red-${uid})`}
            fill="none"
            stroke="#B4533A"
            strokeWidth="54"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeOpacity=".72"
          >
            <path d="M472 664 L864 1040 Q925 1096 986 1040 L1386 664" />
            <path d="M470 1270 L760 950" />
          </g>
          {/* 墨蓝信封盖（最上，暗色提亮） */}
          <path
            d="M530 628 Q530 580 578 580 H1352 Q1400 580 1400 628 V640 L1046 934 Q965 1000 884 934 L530 640 Z"
            fill="hsl(var(--brand-ink))"
            fillOpacity=".97"
          />
        </g>
      </svg>
      {withWordmark ? (
        <span className="font-serif text-[16px] font-bold leading-6 tracking-[.01em]">归一</span>
      ) : null}
    </span>
  )
}
