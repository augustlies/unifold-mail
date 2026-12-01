import { motion } from 'motion/react'
import { t } from '../appI18n'
import { usePorcelainMotion } from '../lib/motion'
import { applySkin, useSkin, type Skin } from '../lib/skin'
import { cn } from '../lib/utils'
import { Button } from './ui/button'

/** 三档皮肤瓷片：色块示意皮肤本身的画布 + 主色（与当前生效的令牌无关，所以写死示意色）。 */
const OPTIONS: ReadonlyArray<{ value: Skin; labelKey: string; swatch: string }> = [
  {
    value: 'porcelain',
    labelKey: 'appearance.skin.porcelain',
    swatch: 'linear-gradient(135deg, #faf9f5 0 50%, #a3543c 50% 100%)',
  },
  {
    value: 'kiroween',
    labelKey: 'appearance.skin.kiroween',
    swatch: 'linear-gradient(135deg, #1A0B2E 0 50%, #FF7518 50% 100%)',
  },
  {
    value: 'glass',
    labelKey: 'appearance.skin.glass',
    swatch: 'linear-gradient(135deg, #f5f5f7 0 50%, #0066cc 50% 100%)',
  },
]

/**
 * 皮肤单选（KW-01）：挂在外观主题卡片里、深浅色三档下面，与深浅色正交。
 * 外观与 `ThemePicker` 一致（内凹暖釉槽 + 凸起瓷片），减少动效时关闭 `layoutId` 位移。
 */
export interface SkinPickerProps {
  /** 设置页行内用：只渲染分段控件（无标题与说明），由 `labelledBy` 指向行名。 */
  compact?: boolean
  labelledBy?: string
}

export function SkinPicker({ compact = false, labelledBy }: SkinPickerProps = {}) {
  const skin = useSkin()
  const { tabPill } = usePorcelainMotion()

  const group = (
      <div
        role="group"
        aria-labelledby={compact ? labelledBy : 'skin-picker-title'}
        className="inline-flex max-w-full flex-wrap items-center gap-1 rounded-full bg-muted p-1 [box-shadow:inset_0_1px_2px_0_rgb(var(--porcelain-shadow-rgb)/0.12)]"
      >
        {OPTIONS.map((option) => {
          const active = option.value === skin
          return (
            <Button
              key={option.value}
              type="button"
              size="sm"
              variant="ghost"
              aria-pressed={active}
              onClick={() => applySkin(option.value)}
              className={cn(
                'relative h-8 gap-2 rounded-full px-3 text-xs font-medium transition-colors duration-150 ease-out hover:bg-transparent',
                active ? 'font-semibold text-accent' : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {active ? (
                <motion.span
                  layoutId="skin-preference-pill"
                  aria-hidden="true"
                  transition={tabPill}
                  className="absolute inset-0 rounded-full bg-porcelain-raised shadow-porcelain-btn ring-2 ring-inset ring-accent"
                />
              ) : null}
              <span
                aria-hidden="true"
                className="relative z-10 h-3.5 w-3.5 shrink-0 rounded-full border border-porcelain-rim"
                style={{ background: option.swatch }}
              />
              <span className="relative z-10">{t(option.labelKey)}</span>
            </Button>
          )
        })}
      </div>
  )

  if (compact) return group

  return (
    <div className="mt-5 space-y-2">
      <h3 id="skin-picker-title" className="text-sm font-medium text-foreground">
        {t('appearance.skin.title')}
      </h3>
      <p className="text-sm text-muted-foreground">{t('appearance.skin.intro')}</p>
      {group}
    </div>
  )
}
