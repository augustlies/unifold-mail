/**
 * Kiroween 应用外壳氛围（KW-03）：只在 `<html data-theme="kiroween">` 时渲染，其余时候返回 null。
 * - `KiroweenBackdrop`：App 根节点（`data-shell="app"`）的第一个子节点。`fixed inset-0`，层级 -1；
 *   （夜光 + 雾）kiroween.css 让根节点 `isolation: isolate`，所以它画在根的画布底色之上、外壳所有内容之下，
 *   对话框、菜单与提示挂在 `<body>`，始终在它上面。
 * - `KiroweenSidebarDecor`：侧栏品牌行右侧的留白，一角蛛网 + 一只吊丝蜘蛛（垂在写信按钮右边的空白里）。
 * 都是 `aria-hidden` + `.kw-decor`（不拦截点击）；动效只动 transform/opacity，减少动效时关。
 */
import { useSkin } from '../../lib/skin'
import { KiroweenSpiderweb } from './KiroweenArt'
import { KiroweenDanglingSpider } from './KiroweenNightArt'

/** 雾带：两条横向漂移的径向渐变，颜色取 `--kw-fog`，不用噪声滤镜。 */
export function KiroweenFog({ className = '' }: { className?: string }) {
  return (
    <div aria-hidden="true" className={`kw-decor pointer-events-none absolute inset-x-0 bottom-0 h-48 overflow-hidden ${className}`}>
      <div className="kw-fog kw-fog-a absolute bottom-0 left-0 h-full w-[200%]" />
      <div className="kw-fog kw-fog-b absolute -bottom-6 left-[-50%] h-3/4 w-[200%]" />
    </div>
  )
}

/** 外壳背后的夜空：右上角淡紫夜光，底部漂雾（KW-04 去掉了会被视口角裁掉的大月亮，月亮只留顶部栏那一弯）。 */
export function KiroweenBackdrop() {
  const skin = useSkin()
  if (skin !== 'kiroween') return null
  return (
    <div
      aria-hidden="true"
      data-testid="kiroween-backdrop"
      className="kw-decor kw-backdrop fixed inset-0 -z-10 overflow-hidden"
    >
      <KiroweenFog />
    </div>
  )
}

/** 侧栏右上角：蛛网从角上扇开，一只蜘蛛吊在丝上轻晃。 */
export function KiroweenSidebarDecor() {
  const skin = useSkin()
  if (skin !== 'kiroween') return null
  return (
    <div aria-hidden="true" data-testid="kiroween-sidebar-decor" className="kw-decor relative ml-auto h-9 w-14 shrink-0 self-start">
      <span className="absolute -right-[18px] -top-4 inline-block -scale-x-100">
        <KiroweenSpiderweb size={60} />
      </span>
      <KiroweenDanglingSpider length={52} className="absolute -top-4 right-2" />
    </div>
  )
}
