import type { Config } from 'tailwindcss'
import animate from 'tailwindcss-animate'

// 设计令牌见仓库根 DESIGN.md（权威源 docs/design/porcelain/TOKENS.md）；
// 颜色与阴影数值只写在 web/src/styles/porcelain.css 的 CSS 变量里，这里只做映射。
const token = (name: string) => `hsl(var(--${name}) / <alpha-value>)`
const raw = (name: string) => `var(--${name})`

const config: Config = {
  darkMode: 'class',
  content: ['./src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        border: token('border'),
        input: token('input'),
        ring: token('ring'),
        background: token('background'),
        foreground: token('foreground'),
        faint: token('faint'),
        selected: token('selected'),
        'brand-ink': token('brand-ink'),
        'logo-tile': token('logo-tile'),
        'porcelain-raised': token('porcelain-raised'),
        'porcelain-reading': token('porcelain-reading'),
        'porcelain-rim': token('porcelain-rim'),
        primary: {
          DEFAULT: token('primary'),
          foreground: token('primary-foreground'),
          hover: token('primary-hover'),
          active: token('primary-active'),
          disabled: token('primary-disabled'),
        },
        'primary-disabled-foreground': token('primary-disabled-foreground'),
        secondary: { DEFAULT: token('secondary'), foreground: token('secondary-foreground') },
        destructive: {
          DEFAULT: token('destructive'),
          foreground: token('destructive-foreground'),
          soft: token('destructive-soft'),
        },
        success: { DEFAULT: token('success'), soft: token('success-soft'), dot: token('success-dot') },
        warning: { DEFAULT: token('warning'), soft: token('warning-soft'), dot: token('warning-dot') },
        muted: { DEFAULT: token('muted'), foreground: token('muted-foreground') },
        accent: {
          DEFAULT: token('accent'),
          foreground: token('accent-foreground'),
          soft: token('accent-soft'),
        },
        popover: { DEFAULT: token('popover'), foreground: token('popover-foreground') },
        card: { DEFAULT: token('card'), foreground: token('card-foreground') },
        sidebar: { DEFAULT: token('sidebar'), foreground: token('sidebar-foreground') },
      },
      borderRadius: {
        // 白瓷圆角：大瓷板 18px、卡片 16px、列表行 14px、控件 10px、徽章 7px。
        slab: raw('radius-slab'),
        card: raw('radius-card'),
        row: raw('radius-row'),
        lg: raw('radius'),
        md: raw('radius'),
        sm: raw('radius-sm'),
        pill: raw('radius-pill'),
      },
      fontFamily: {
        sans: ['Geist', '"Noto Sans CJK SC"', '"Noto Sans SC"', '"PingFang SC"', '"Microsoft YaHei"', 'sans-serif'],
        serif: [
          '"Noto Serif SC"',
          '"Noto Serif CJK SC"',
          '"Source Han Serif SC"',
          '"Songti SC"',
          'STSong',
          'serif',
        ],
        mono: ['ui-monospace', '"SF Mono"', 'Menlo', 'Consolas', 'monospace'],
      },
      boxShadow: {
        pane: raw('pane-shadow'),
        porcelain: raw('shadow-porcelain'),
        'porcelain-raised': raw('shadow-porcelain-raised'),
        'porcelain-float': raw('shadow-porcelain-float'),
        'porcelain-btn': raw('shadow-porcelain-btn'),
        cobalt: raw('shadow-cobalt'),
      },
    },
  },
  plugins: [animate],
}

export default config
