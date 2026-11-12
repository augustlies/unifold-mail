import { useState } from 'react'
import { t } from '../appI18n'
import { Button } from './ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './ui/card'

export type LightTheme = 'white' | 'cream'

export const THEME_STORAGE_KEY = 'unifold.web.theme'

const CREAM_CLASS = 'theme-cream'

export function readLightTheme(): LightTheme {
  try {
    return window.localStorage.getItem(THEME_STORAGE_KEY) === 'cream' ? 'cream' : 'white'
  } catch {
    return 'white'
  }
}

export function applyLightTheme(theme: LightTheme): void {
  const root = document.documentElement
  if (theme === 'cream') {
    root.classList.add(CREAM_CLASS)
  } else {
    root.classList.remove(CREAM_CLASS)
  }
  try {
    if (theme === 'cream') {
      window.localStorage.setItem(THEME_STORAGE_KEY, 'cream')
    } else {
      window.localStorage.removeItem(THEME_STORAGE_KEY)
    }
  } catch {
    // 存储不可用时仅切换当前会话 class
  }
}

const OPTIONS: Array<{ value: LightTheme; labelKey: string; swatch: string }> = [
  { value: 'white', labelKey: 'appearance.white', swatch: '#FFFFFF' },
  { value: 'cream', labelKey: 'appearance.cream', swatch: 'hsl(40 25% 95.3%)' },
]

export function ThemePicker() {
  const [theme, setTheme] = useState<LightTheme>(() => readLightTheme())

  const handleSelect = (next: LightTheme) => {
    applyLightTheme(next)
    setTheme(next)
  }

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle>{t('appearance.title')}</CardTitle>
        <CardDescription>{t('appearance.intro')}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-wrap gap-2">
        {OPTIONS.map((option) => {
          const active = theme === option.value
          return (
            <Button
              key={option.value}
              type="button"
              variant={active ? 'default' : 'outline'}
              aria-pressed={active}
              onClick={() => handleSelect(option.value)}
            >
              <span
                aria-hidden="true"
                className="h-4 w-4 rounded-full border border-border"
                style={{ backgroundColor: option.swatch }}
              />
              {t(option.labelKey)}
            </Button>
          )
        })}
      </CardContent>
    </Card>
  )
}
