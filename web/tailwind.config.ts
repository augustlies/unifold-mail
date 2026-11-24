import type { Config } from 'tailwindcss'
import animate from 'tailwindcss-animate'

// 设计令牌见仓库根 DESIGN.md（权威源 docs/design/porcelain/TOKENS.md）；
// 颜色与阴影数值只写在 web/src/styles/porcelain.css 的 CSS 变量里，这里只做映射。
// 视觉语言：Claude-inspired 暖奶油画布 —— 珊瑚 CTA + 衬线 display 标题 + 暗面产品块。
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
        // 暗面产品块：恒暗的表面（不随深浅主题反转），文字用 island-* 三档。
        island: {
          DEFAULT: raw('island-bg'),
          fg: raw('island-fg'),
          soft: raw('island-soft'),
          rim: raw('island-rim'),
        },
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
        // 圆角四档：大容器 16px、卡片/浮层 12px、控件 8px、徽章小方块 6px、胶囊 9999px。
        slab: raw('radius-slab'),
        card: raw('radius-card'),
        row: raw('radius-row'),
        lg: raw('radius'),
        md: raw('radius'),
        sm: raw('radius-sm'),
        pill: raw('radius-pill'),
      },
      fontFamily: {
        // 正文：Inter 起手，缺字时按系统 CJK 栈回落（不外链、不自托管字体）。
        sans: [
          'Inter',
          '-apple-system',
          'BlinkMacSystemFont',
          '"Segoe UI"',
          'Roboto',
          '"Noto Sans SC"',
          '"PingFang SC"',
          '"Microsoft YaHei"',
          'sans-serif',
        ],
        // Display：Copernicus 不可得时退回 Tiempos / Georgia，仍是衬线点题（不加粗）。
        serif: ['Copernicus', '"Tiempos Headline"', 'Georgia', '"Times New Roman"', '"Noto Serif SC"', '"Songti SC"', 'serif'],
        display: ['Copernicus', '"Tiempos Headline"', 'Georgia', '"Times New Roman"', '"Noto Serif SC"', '"Songti SC"', 'serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', '"SF Mono"', 'Menlo', 'Consolas', 'monospace'],
      },
      letterSpacing: {
        'display-xl': '-1.5px',
        'display-lg': '-1px',
        'display-md': '-0.5px',
        'display-sm': '-0.3px',
      },
      fontSize: {
        // 衬线 display 字号：负字距写进行高配置，避免每次手写 tracking。
        'display-xl': ['3.5rem', { lineHeight: '1.04', letterSpacing: '-1.5px' }],
        'display-lg': ['2.75rem', { lineHeight: '1.08', letterSpacing: '-1.2px' }],
        'display-md': ['2rem', { lineHeight: '1.15', letterSpacing: '-0.8px' }],
        'display-sm': ['1.5rem', { lineHeight: '1.25', letterSpacing: '-0.5px' }],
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
