/**
 * Kiroween 装饰的摆放（KW-01）：只在 `<html data-theme="kiroween">` 时渲染，其余时候返回 null。
 * - `KiroweenHeaderDecor`：顶部栏里的弹性空白（`flex-1`），由布局本身保证不压住按钮与文字。
 * - `KiroweenLoginScene`：登录页四角，`md` 以上才出现（窄屏没有留白），层级在登录卡之下。
 * 都是 `aria-hidden` + `pointer-events: none`；漂浮动效由 `.kw-float` / `.kw-flutter` 提供，减少动效时不动。
 * 邮件列表、审批卡与阅读区不放装饰。
 */
import { useSkin } from '../../lib/skin'
import { KiroweenBat, KiroweenGhost, KiroweenPumpkin, KiroweenSpiderweb } from './KiroweenArt'
import { KiroweenFog } from './KiroweenAtmosphere'
import { KiroweenDanglingSpider, KiroweenGraveyard, KiroweenMoon } from './KiroweenNightArt'

/** 顶部栏弹性空白：左角蛛网挂一只吊丝蜘蛛，一只蝙蝠和一只幽灵慢慢飘过（KW-03），右端一弯小月亮。 */
export function KiroweenHeaderDecor() {
  const skin = useSkin()
  if (skin !== 'kiroween') return null
  return (
    <div
      aria-hidden="true"
      data-testid="kiroween-header-decor"
      className="kw-decor relative h-full min-w-0 flex-1 self-stretch overflow-hidden"
    >
      <KiroweenSpiderweb size={40} className="absolute left-0 top-0" />
      <KiroweenDanglingSpider length={14} className="absolute left-6 top-0" />
      <span className="kw-drift absolute inset-x-0 top-1.5 inline-block">
        <span className="kw-flutter inline-block"><KiroweenBat size={30} /></span>
      </span>
      <span className="kw-drift kw-drift-slow absolute inset-x-0 top-1 inline-block">
        <span className="kw-float inline-block"><KiroweenGhost size={22} /></span>
      </span>
      <KiroweenMoon size={24} className="absolute right-3 top-1/2 -translate-y-1/2 opacity-90" />
    </div>
  )
}

/** 登录页场景（最丰富）：月亮与月晕、左上蛛网挂蜘蛛、蝙蝠群、底部墓园剪影与漂雾、南瓜灯、幽灵与翻转的蛛网。
 *  图层自下而上：月亮 → 墓园 → 雾 → 其余角色；整块在登录卡（z-10）之下。 */
export function KiroweenLoginScene() {
  const skin = useSkin()
  if (skin !== 'kiroween') return null
  return (
    <div
      aria-hidden="true"
      data-testid="kiroween-login-scene"
      className="kw-decor fixed inset-0 z-0 hidden overflow-hidden md:block"
    >
      <div className="kw-moon-glow absolute right-[12%] top-[6%] h-72 w-72 -translate-y-1/4 translate-x-1/4 rounded-full" />
      <KiroweenMoon size={120} className="absolute right-[14%] top-[10%]" />
      <KiroweenGraveyard size={1200} className="absolute bottom-0 left-1/2 h-auto w-full max-w-none -translate-x-1/2 opacity-90" />
      <KiroweenFog className="h-56" />
      <KiroweenSpiderweb size={140} spider className="absolute left-0 top-0" />
      <KiroweenDanglingSpider length={90} className="absolute left-48 top-0" />
      <span className="kw-flutter absolute right-16 top-14 inline-block">
        <KiroweenBat size={64} />
      </span>
      <span className="kw-flutter absolute right-28 top-28 inline-block [animation-delay:1.2s]">
        <KiroweenBat size={36} />
      </span>
      <span className="kw-flutter absolute left-[38%] top-[8%] inline-block [animation-delay:2.1s]">
        <KiroweenBat size={28} />
      </span>
      <KiroweenPumpkin size={112} className="absolute bottom-6 left-8" />
      <span className="absolute bottom-0 right-0 inline-block -scale-x-100 -scale-y-100">
        <KiroweenSpiderweb size={120} />
      </span>
      <span className="kw-float absolute bottom-24 right-10 inline-block">
        <KiroweenGhost size={48} />
      </span>
    </div>
  )
}
