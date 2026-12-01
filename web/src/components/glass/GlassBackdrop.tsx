/**
 * 液态玻璃皮肤的环境背景（GL-01）：只在 `<html data-theme="glass">` 时渲染，其余时候返回 null。
 * 玻璃要背后有东西才看得出折射与磨砂，这里用纯 CSS 柔和色场（浅色 Parchment + 淡蓝/淡紫光晕，
 * 深色近黑 + 深蓝光晕，颜色取 glass.css 的 `--gl-ambient-*`），不用任何图片或外部素材。
 * - `placement="shell"`：App 根节点（`data-shell="app"`）的子节点，`fixed -z-10`；glass.css 用
 *   `:has(> .gl-backdrop)` 让父节点 isolation，所以它画在根底色之上、外壳内容之下；
 *   对话框、菜单与提示挂在 `<body>`，始终在它上面。
 * - `placement="login"`：登录页 `fixed z-0`（同 KiroweenLoginScene），登录卡（`z-10`）在它上面。
 * `aria-hidden`、`pointer-events:none`；光晕缓慢漂移只动 transform，减少动效时静止。
 */
import { useSkin } from '../../lib/skin'

export interface GlassBackdropProps {
  placement?: 'shell' | 'login'
}

export function GlassBackdrop({ placement = 'shell' }: GlassBackdropProps) {
  const skin = useSkin()
  if (skin !== 'glass') return null
  return (
    <div
      aria-hidden="true"
      data-testid="glass-backdrop"
      className={`gl-decor gl-backdrop fixed inset-0 overflow-hidden ${placement === 'login' ? 'z-0' : '-z-10'}`}
    >
      <div className="gl-ambient gl-drift absolute -inset-[12%]" />
    </div>
  )
}
