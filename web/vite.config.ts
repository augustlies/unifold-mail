import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import tailwindcss from 'tailwindcss'
import { defineConfig, type Plugin } from 'vite'

// 前端只有一个入口 App.tsx：HTML 外壳与 Tailwind 入口样式都由本插件在内存中提供，
// 因此 web/ 下不再需要 index.html / index.css / tsconfig.json 等额外文件
// （M1.md 要求单个小任务改动文件数 ≤ 5，详见本次提交说明）。
const CSS_ID = 'virtual:unifold.css'

// 设计令牌（仓库根 DESIGN.md，来源 docs/design/web/TOKENS.md）：浅色 :root、深色 .dark；
// 未手动加 .dark 时由 prefers-color-scheme 跟随系统（.light 可强制浅色）。
const LIGHT_VARS = `
    --background: 0 0% 100%;
    --foreground: 0 0% 9%;
    --card: 0 0% 100%;
    --card-foreground: 0 0% 9%;
    --popover: 0 0% 100%;
    --popover-foreground: 0 0% 9%;
    --sidebar: 0 0% 100%;
    --sidebar-foreground: 0 0% 9%;
    --muted: 0 0% 96.1%;
    --muted-foreground: 0 0% 40%;
    --secondary: 0 0% 96.1%;
    --secondary-foreground: 0 0% 9%;
    --faint: 0 0% 55%;
    --selected: 0 0% 92.2%;
    --primary: 0 0% 9%;
    --primary-foreground: 0 0% 100%;
    --accent: 245.2 41.4% 27.5%;
    --accent-foreground: 0 0% 100%;
    --accent-soft: 253.3 27.3% 93.5%;
    --border: 0 0% 89.8%;
    --input: 0 0% 83.1%;
    --ring: 245.2 41.4% 27.5%;
    --destructive: 11.9 60% 41.2%;
    --destructive-foreground: 0 0% 100%;
    --destructive-soft: 17.1 53.8% 92.4%;
    --success: 114.2 16.9% 35.9%;
    --success-soft: 100 22% 92%;
    --success-dot: 107.6 16.7% 60%;
    --warning: 36 76.9% 30.6%;
    --warning-soft: 38 65.2% 91%;
    --warning-dot: 35.7 63.3% 59.4%;
    --brand-ink: 247.3 35.7% 22.5%;
    --logo-tile: 0 0% 100%;
    --pane-shadow: -1px 0 0 hsl(var(--border)), -16px 0 32px rgba(26, 24, 22, 0.08);
    color-scheme: light;`

const CREAM_VARS = `
    --background: 40 25% 95.3%;
    --foreground: 30 8.3% 9.4%;
    --card: 34.3 100% 98.6%;
    --card-foreground: 30 8.3% 9.4%;
    --popover: 34.3 100% 98.6%;
    --popover-foreground: 30 8.3% 9.4%;
    --sidebar: 40 25% 95.3%;
    --sidebar-foreground: 30 8.3% 9.4%;
    --muted: 37.5 25% 93.7%;
    --muted-foreground: 30 4.5% 34.5%;
    --secondary: 37.5 25% 93.7%;
    --secondary-foreground: 30 8.3% 9.4%;
    --faint: 30 4.1% 52.2%;
    --selected: 35 23.1% 89.8%;
    --primary: 30 8.3% 9.4%;
    --primary-foreground: 34.3 100% 98.6%;
    --accent-foreground: 34.3 100% 98.6%;
    --border: 36 17.9% 89%;
    --input: 36.9 14.6% 82.5%;
    --destructive-foreground: 34.3 100% 98.6%;
    --logo-tile: 34.3 100% 98.6%;`

const DARK_VARS = `
    --background: 30 5.9% 6.7%;
    --foreground: 0 0% 92.9%;
    --card: 30 4.3% 9%;
    --card-foreground: 0 0% 92.9%;
    --popover: 30 4.3% 9%;
    --popover-foreground: 0 0% 92.9%;
    --sidebar: 30 5.9% 6.7%;
    --sidebar-foreground: 0 0% 92.9%;
    --muted: 20 5.3% 11.2%;
    --muted-foreground: 32.7 5.6% 61.8%;
    --secondary: 20 5.3% 11.2%;
    --secondary-foreground: 0 0% 92.9%;
    --faint: 30 4.3% 45.9%;
    --selected: 30 4.8% 16.5%;
    --primary: 0 0% 92.9%;
    --primary-foreground: 30 5.9% 6.7%;
    --accent: 245.9 49.6% 75.9%;
    --accent-foreground: 30 5.9% 6.7%;
    --accent-soft: 247.2 27.5% 17.8%;
    --border: 30 4.8% 16.5%;
    --input: 30 5.3% 22.4%;
    --ring: 245.9 49.6% 75.9%;
    --destructive: 14.7 69.4% 66.7%;
    --destructive-foreground: 30 5.9% 6.7%;
    --destructive-soft: 14.4 32.5% 15.1%;
    --success: 105 20.2% 65.1%;
    --success-soft: 115 16.7% 14.1%;
    --success-dot: 107.6 16.7% 60%;
    --warning: 36.1 67% 65.5%;
    --warning-soft: 36.9 39.4% 12.9%;
    --warning-dot: 35.7 63.3% 59.4%;
    --brand-ink: 245.5 36.7% 64.7%;
    --logo-tile: 38.2 16.9% 87.3%;
    --pane-shadow: -1px 0 0 hsl(var(--border)), -16px 0 32px rgba(0, 0, 0, 0.4);
    color-scheme: dark;`

const CSS_CODE = `@tailwind base;
@tailwind components;
@tailwind utilities;

@layer base {
  :root {${LIGHT_VARS}
    --radius: 0.375rem;
  }

  .dark {${DARK_VARS}
  }

  @media (prefers-color-scheme: dark) {
    :root:not(.light) {${DARK_VARS}
    }
  }

  @media (prefers-color-scheme: light) {
    :root.theme-cream:not(.dark) {${CREAM_VARS}
    }
  }

  :root.light.theme-cream {${CREAM_VARS}
  }

  * {
    @apply border-border;
    scrollbar-width: thin;
    scrollbar-color: hsl(var(--input)) transparent;
  }

  html,
  body,
  #root {
    min-height: 100%;
  }

  body {
    @apply m-0 bg-background text-foreground font-sans;
    font-size: 14px;
    line-height: 1.5;
    caret-color: hsl(var(--accent));
    -webkit-font-smoothing: antialiased;
    text-rendering: optimizeLegibility;
  }

  ::selection {
    background-color: hsl(var(--accent-soft));
    color: hsl(var(--foreground));
  }

  :focus-visible {
    outline: 2px solid hsl(var(--ring));
    outline-offset: 2px;
  }

  ::-webkit-scrollbar {
    width: 10px;
    height: 10px;
  }

  ::-webkit-scrollbar-track {
    background: transparent;
  }

  ::-webkit-scrollbar-thumb {
    background-color: hsl(var(--input));
    border: 2px solid transparent;
    border-radius: 9999px;
    background-clip: content-box;
  }

  ::-webkit-scrollbar-thumb:hover {
    background-color: hsl(var(--faint));
  }

  @media (prefers-reduced-motion: reduce) {
    *,
    *::before,
    *::after {
      animation-duration: 0.01ms !important;
      animation-iteration-count: 1 !important;
      transition-duration: 0.01ms !important;
      scroll-behavior: auto !important;
    }
  }
}

@layer utilities {
  @media (max-width: 1023.98px) {
    .font-serif {
      font-family: theme('fontFamily.sans');
    }
  }
}`

function shell(body: string): string {
  return `<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
    <meta name="theme-color" content="#F6F4F0" />
    <link rel="manifest" href="/manifest.webmanifest" />
    <link rel="icon" href="/brand/favicon.ico" sizes="any" />
    <link rel="icon" type="image/svg+xml" href="/brand/favicon.svg" />
    <link rel="apple-touch-icon" href="/brand/apple-touch-icon-180.png" />
    <meta name="mobile-web-app-capable" content="yes" />
    <meta name="apple-mobile-web-app-capable" content="yes" />
    <meta name="apple-mobile-web-app-title" content="归一" />
    <meta name="apple-mobile-web-app-status-bar-style" content="default" />
    <meta
      name="description"
      content="归一 Unifold —— 自托管多邮箱聚合与 AI Agent 安全网关"
    />
    <title>归一 Unifold</title>
    <script>try { if (localStorage.getItem('unifold.web.theme') === 'cream') document.documentElement.classList.add('theme-cream') } catch (e) {}</script>
  </head>
  <body>
    <div id="root"></div>
    <noscript>请启用 JavaScript 以使用归一 Unifold。</noscript>
${body}
  </body>
</html>
`
}

function appShell(): Plugin {
  return {
    name: 'unifold-app-shell',
    resolveId(id) {
      return id === CSS_ID ? `\0${CSS_ID}` : null
    },
    load(id) {
      return id === `\0${CSS_ID}` ? CSS_CODE : null
    },
    configureServer(server) {
      // 交给 transformIndexHtml 走一遍插件管线，React Refresh 的 preamble 与
      // /@vite/client 才会被注入（否则开发模式下 App.tsx 不会挂载）。
      server.middlewares.use((req, res, next) => {
        const url = req.url ?? '/'
        const wantsHtml = (req.headers.accept ?? '').includes('text/html')
        if (!wantsHtml || url.startsWith('/api') || url.includes('.')) {
          next()
          return
        }
        void server
          .transformIndexHtml(url, shell('    <script type="module" src="/src/App.tsx"></script>'))
          .then((html) => {
            res.setHeader('Content-Type', 'text/html; charset=utf-8')
            res.end(html)
          })
          .catch(next)
      })
    },
    generateBundle(_options, bundle) {
      let entryFile = ''
      const cssFiles: string[] = []
      for (const file of Object.values(bundle)) {
        if (file.type === 'chunk' && file.isEntry) entryFile = file.fileName
        else if (file.type === 'asset' && file.fileName.endsWith('.css')) {
          cssFiles.push(file.fileName)
        }
      }
      const tags = [
        ...cssFiles.map((name) => `    <link rel="stylesheet" href="/${name}" />`),
        ...(entryFile ? [`    <script type="module" src="/${entryFile}"></script>`] : []),
      ]
      this.emitFile({ type: 'asset', fileName: 'index.html', source: shell(tags.join('\n')) })
    },
  }
}

// 生产环境由 Go 二进制托管静态资源；开发时把 /api 代理到本地后端，Cookie 保持同源。
// Tailwind 3 通过 Vite 内联 PostCSS 配置接入，构建链只有 MIT 依赖
// （Tailwind 4 会引入白名单外的 MPL-2.0 lightningcss）。
export default defineConfig({
  plugins: [react(), appShell()],
  css: {
    postcss: {
      plugins: [tailwindcss({ config: fileURLToPath(new URL('./tailwind.config.ts', import.meta.url)) })],
    },
  },
  // shadcn/ui 的 @/ 别名（vitest 共用本配置）；与 tsconfig.json 的 paths 保持一致。
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8080',
        changeOrigin: false,
      },
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    rollupOptions: { input: 'src/App.tsx' },
  },
})
