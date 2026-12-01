/**
 * 液态玻璃皮肤（GL-01）里唯一静态引用 `glisse`（MIT，Apple Liquid Glass 的 React 实现）的模块。
 * 只允许经 `GlassChrome` 的 `React.lazy(() => import('./glisseMaterial'))` 动态加载，
 * 这样 glisse（约 350KB，样式内联在 JS 里注入）单独成懒加载 chunk，默认皮肤与 Kiroween 的首屏不含它。
 * 只用它的 `Glass` 材质做装饰底层；按钮、输入框、菜单等仍用 `ui/` 的 shadcn 组件（铁律 10，D-29）。
 */
export { Glass as default } from 'glisse'
