/**
 * Kiroween 空状态插画（KW-03）：邮件列表空 → 墓碑后探头的小幽灵；搜索无结果 → 南瓜灯；
 * 审批无待办 → 冒泡的坩埚。只画图不带文字（文案由调用方按皮肤取 `kiroween.empty.*`），整块 `aria-hidden`。
 * 调用方先判断 `useSkin() === 'kiroween'` 再渲染它，白瓷皮肤下保留原来的 lucide 图标。
 */
import { KiroweenGhost, KiroweenPumpkin } from './KiroweenArt'
import { KiroweenCauldron, KiroweenTombstone } from './KiroweenNightArt'

export type KiroweenEmptyKind = 'inbox' | 'search' | 'approvals'

export interface KiroweenEmptyArtProps {
  kind: KiroweenEmptyKind
}

export function KiroweenEmptyArt({ kind }: KiroweenEmptyArtProps) {
  return (
    <span aria-hidden="true" data-testid={`kiroween-empty-${kind}`} className="kw-decor relative mb-1 inline-flex h-20 w-24 items-end justify-center">
      {kind === 'inbox' ? (
        <>
          <span className="kw-float absolute right-1 top-0 inline-block"><KiroweenGhost size={30} /></span>
          <KiroweenTombstone size={58} className="relative" />
        </>
      ) : null}
      {kind === 'search' ? <KiroweenPumpkin size={80} /> : null}
      {kind === 'approvals' ? <KiroweenCauldron size={80} /> : null}
    </span>
  )
}
