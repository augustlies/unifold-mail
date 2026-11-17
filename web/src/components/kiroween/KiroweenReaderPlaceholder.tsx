/**
 * Kiroween 阅读区占位（KW-04）：未选中邮件时，皮肤下用它替换白瓷的 MailOpen 占位。
 * 水晶球插画 + 皮肤文案（`kiroween.reader.title`）+ 原提示（`mail.inbox.selectPrompt`）作第二行；
 * 顶部留白里有一只幽灵慢慢横飘（`.kw-drift`，只在这块无文字、无控件的横条里，减少动效时静止）。
 * 调用方先判断 `useSkin() === 'kiroween'`；白瓷皮肤保留原占位。
 */
import { t } from '../../appI18n'
import { KiroweenGhost } from './KiroweenArt'
import { KiroweenCrystalBall } from './KiroweenNightArt'

export function KiroweenReaderPlaceholder() {
  return (
    <aside aria-label={t('mail.reader.regionLabel')} data-testid="kiroween-reader-placeholder"
      className="relative flex min-h-full flex-col items-center justify-center gap-3 overflow-hidden px-10 py-16 text-center">
      <div aria-hidden="true" data-testid="kiroween-reader-ghost" className="kw-decor absolute inset-x-0 top-[12%] h-12 overflow-hidden">
        <span className="kw-drift kw-drift-slow absolute inset-x-0 top-0 inline-block opacity-70">
          <span className="kw-float inline-block"><KiroweenGhost size={34} /></span>
        </span>
      </div>
      <span aria-hidden="true" className="kw-decor mb-1 inline-flex"><KiroweenCrystalBall size={120} /></span>
      <p className="font-medium text-foreground">{t('kiroween.reader.title')}</p>
      <p className="max-w-sm text-sm leading-relaxed text-muted-foreground">{t('mail.inbox.selectPrompt')}</p>
    </aside>
  )
}
