export interface BrandLogoProps {
  /** 图形边长或横排组合高度（px），默认 28。 */
  size?: number
  /** 是否使用横排图文组合标志。 */
  withWordmark?: boolean
}

const ALT_TEXT = '归一 Unifold'

/**
 * 品牌 logo：引用 `web/public/brand/` 正式素材，规范见 `docs/brand/USAGE.md`。
 * - `withWordmark`: 横排组合 `/brand/lockup-horizontal.svg`（高度 ≥ 24px），深色模式用 `-ondark`。
 * - 否则: 主标 `/brand/mark-color.svg`（≥ 32px），小于 32px 改用 `/brand/favicon.svg`（两主题共用）。
 */
export function BrandLogo({ size = 28, withWordmark = false }: BrandLogoProps) {
  if (withWordmark) {
    const height = Math.max(24, size)
    return (
      <span className="inline-flex shrink-0 items-center p-1">
        <img
          src="/brand/lockup-horizontal.svg"
          alt={ALT_TEXT}
          height={height}
          style={{ height, width: 'auto' }}
          className="block w-auto shrink-0 select-none dark:hidden"
          draggable={false}
          decoding="async"
        />
        <img
          src="/brand/lockup-horizontal-ondark.svg"
          alt=""
          aria-hidden="true"
          height={height}
          style={{ height, width: 'auto' }}
          className="hidden w-auto shrink-0 select-none dark:block"
          draggable={false}
          decoding="async"
        />
      </span>
    )
  }

  if (size < 32) {
    return (
      <span className="inline-flex shrink-0 items-center p-1">
        <img
          src="/brand/favicon.svg"
          alt={ALT_TEXT}
          width={size}
          height={size}
          style={{ width: size, height: size }}
          className="block shrink-0 select-none"
          draggable={false}
          decoding="async"
        />
      </span>
    )
  }

  return (
    <span className="inline-flex shrink-0 items-center p-1">
      <img
        src="/brand/mark-color.svg"
        alt={ALT_TEXT}
        width={size}
        height={size}
        style={{ width: size, height: size }}
        className="block shrink-0 select-none dark:hidden"
        draggable={false}
        decoding="async"
      />
      <img
        src="/brand/mark-ondark.svg"
        alt=""
        aria-hidden="true"
        width={size}
        height={size}
        style={{ width: size, height: size }}
        className="hidden shrink-0 select-none dark:block"
        draggable={false}
        decoding="async"
      />
    </span>
  )
}
