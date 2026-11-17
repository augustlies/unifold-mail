import { motion } from 'motion/react'
import { useState } from 'react'
import { t } from '../appI18n'
import { usePorcelainMotion } from '../lib/motion'
import { cn } from '../lib/utils'
import { SkinPicker } from './SkinPicker'
import { Button } from './ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './ui/card'

/** 亮暗三档：跟随系统 / 浅色 / 深色（白瓷、万圣节是皮肤名，这里不再用瓷名，免得混淆）。 */
export type ThemePreference = 'system' | 'light' | 'dark'

export const THEME_STORAGE_KEY = 'unifold.web.theme'

const DARK_MEDIA_QUERY = '(prefers-color-scheme: dark)'
/** 历史存储值：旧版 `'cream'`（米色）与 `'white'` 都平滑归入白瓷浅色。 */
const LEGACY_LIGHT_VALUES = new Set(['cream', 'white'])

function systemPrefersDark(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia(DARK_MEDIA_QUERY).matches
    : false
}

/** 读外观偏好：历史 `'cream'` 视为白瓷浅色，缺失或存储不可用时跟随系统。 */
export function readThemePreference(): ThemePreference {
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY)
    if (stored === 'dark') return 'dark'
    if (stored === 'light' || (stored !== null && LEGACY_LIGHT_VALUES.has(stored))) return 'light'
  } catch {
    // 存储不可用时按跟随系统处理
  }
  return 'system'
}

/** 是否该给 `<html>` 加 `.dark`：App 的系统监听与首帧内联脚本共用同一判定。 */
export function shouldUseDark(preference: ThemePreference = readThemePreference()): boolean {
  return preference === 'dark' || (preference === 'system' && systemPrefersDark())
}

/** 把偏好落到 `<html>` 的 `.light` / `.dark` 类并写回 localStorage（跟随系统不落存储值）。 */
export function applyThemePreference(preference: ThemePreference): void {
  const root = document.documentElement
  root.classList.remove('theme-cream')
  root.classList.toggle('light', preference === 'light')
  root.classList.toggle('dark', shouldUseDark(preference))
  try {
    if (preference === 'system') window.localStorage.removeItem(THEME_STORAGE_KEY)
    else window.localStorage.setItem(THEME_STORAGE_KEY, preference)
  } catch {
    // 存储不可用时仅切换当前会话 class
  }
}

/** 三档瓷片：跟随系统用半白半墨的半圆示意两套瓷面。 */
const OPTIONS: ReadonlyArray<{ value: ThemePreference; labelKey: string; swatch: string }> = [
  {
    value: 'system',
    labelKey: 'appearance.system',
    swatch: 'linear-gradient(135deg, #FEFDFA 0 50%, #26231F 50% 100%)',
  },
  { value: 'light', labelKey: 'appearance.light', swatch: '#FEFDFA' },
  { value: 'dark', labelKey: 'appearance.dark', swatch: '#26231F' },
]

/**
 * 外观主题瓷片单选器（DESIGN.md「主题」）：内凹暖釉槽里滑动的凸起白瓷片，
 * 减少动效时关闭 `layoutId` 位移，直接切换激活底色。
 */
export interface ThemePickerProps {
  /** 设置页行内用：只渲染三档分段控件（无卡片、无皮肤），由 `labelledBy` 指向行名。 */
  compact?: boolean
  labelledBy?: string
}

export function ThemePicker({ compact = false, labelledBy }: ThemePickerProps = {}) {
  const [preference, setPreference] = useState<ThemePreference>(readThemePreference)
  const { tabPill } = usePorcelainMotion()

  const select = (next: ThemePreference) => {
    applyThemePreference(next)
    setPreference(next)
  }

  const group = (
        <div
          role="group"
          aria-label={labelledBy ? undefined : t('appearance.title')}
          aria-labelledby={labelledBy}
          className="inline-flex max-w-full flex-wrap items-center gap-1 rounded-full bg-muted p-1 [box-shadow:inset_0_1px_2px_0_rgb(var(--porcelain-shadow-rgb)/0.12)]"
        >
          {OPTIONS.map((option) => {
            const active = option.value === preference
            return (
              <Button
                key={option.value}
                type="button"
                size="sm"
                variant="ghost"
                aria-pressed={active}
                onClick={() => select(option.value)}
                className={cn(
                  'relative h-8 gap-2 rounded-full px-3 text-xs font-medium transition-colors duration-150 ease-out hover:bg-transparent',
                  active ? 'font-semibold text-accent' : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {/* 选中态：凸起瓷片 + accent 内描边与文字（深色下瓷片与槽底亮度几乎一样，靠描边区分，≥3:1）。 */}
                {active ? (
                  <motion.span
                    layoutId="theme-preference-pill"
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
    <Card>
      <CardHeader className="pb-3">
        <CardTitle>{t('appearance.title')}</CardTitle>
        <CardDescription>{t('appearance.intro')}</CardDescription>
      </CardHeader>
      <CardContent>
        {group}
        <SkinPicker />
      </CardContent>
    </Card>
  )
}
