import type { Config } from 'tailwindcss'
import animate from 'tailwindcss-animate'

// 设计令牌见仓库根 DESIGN.md（来源 docs/design/web/TOKENS.md）；
// 颜色数值只写在 vite.config.ts 的 :root / .dark CSS 变量里，这里只做映射。
const token = (name: string) => `hsl(var(--${name}) / <alpha-value>)`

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
        primary: { DEFAULT: token('primary'), foreground: token('primary-foreground') },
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
        // 设计稿按钮、输入框、标签、卡片统一 6px：shadcn 常用的 rounded-md 也落在 --radius 上。
        lg: 'var(--radius)',
        md: 'var(--radius)',
        sm: 'calc(var(--radius) - 2px)',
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
        pane: 'var(--pane-shadow)',
      },
    },
  },
  plugins: [animate],
}

export default config
