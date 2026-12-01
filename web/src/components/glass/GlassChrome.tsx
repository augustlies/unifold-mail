/**
 * 液态玻璃皮肤的装饰玻璃底层（GL-01）：只在 `<html data-theme="glass">` 时渲染，其余时候返回 null。
 * - 挂在外壳 chrome（顶部栏、侧栏、手机底栏、登录卡）里作第一个子节点：绝对定位铺满、`z-index:-1`，
 *   宿主由 glass.css 的 `[data-chrome]` 钩子设成 `isolation: isolate` 并去掉实底，所以玻璃画在宿主内容之下。
 * - `aria-hidden` + `inert` + `pointer-events:none`：不进无障碍树、不拦截点击，不包裹也不替换任何控件。
 * - Glisse 的 `Glass` 经 `React.lazy` 动态加载（glisseMaterial chunk）；加载完成前用同色 CSS 磨砂兜底。
 * - 包装元素带 `data-theme="dark"|"light"`，深浅色跟随 `<html>.dark`（Glisse 只认这个属性）。
 * 减少透明度或不支持 backdrop-filter 时，glass.css 把整层隐藏并让宿主回到实色底。
 */
import { lazy, Suspense } from 'react'
import { useSkin } from '../../lib/skin'
import { useDarkClass } from './useDarkClass'

const GlisseGlass = lazy(() => import('./glisseMaterial'))

export type GlassChromeShape = 'sidebar' | 'header' | 'tabbar' | 'login'

export interface GlassChromeProps {
  /** 宿主是哪块 chrome（同时写进 `data-glass-layer`，便于样式与测试区分）。 */
  shape: GlassChromeShape
}

export function GlassChrome({ shape }: GlassChromeProps) {
  const skin = useSkin()
  const dark = useDarkClass()
  if (skin !== 'glass') return null
  return (
    <div
      aria-hidden="true"
      inert
      data-testid={`glass-chrome-${shape}`}
      data-glass-layer={shape}
      data-theme={dark ? 'dark' : 'light'}
      className="gl-decor gl-layer"
    >
      <Suspense fallback={<div className="gl-layer-fallback" />}>
        <GlisseGlass variant="regular" className="gl-material" />
      </Suspense>
    </div>
  )
}
