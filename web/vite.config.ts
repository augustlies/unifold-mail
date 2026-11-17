import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import tailwindcss from 'tailwindcss'
import { defineConfig, loadEnv, type Plugin } from 'vite'

const CSS_ID = 'virtual:unifold.css'

// 主题变量在 web/src/styles/porcelain.css（权威源 docs/design/porcelain/TOKENS.md）。
// 这里只保留 @tailwind 指令、浏览器原生表面与 :root 兜底，避免首帧无样式。
const CSS_CODE = `@tailwind base;
@tailwind components;
@tailwind utilities;

@layer base {
  :root {
    --background: 40 23.1% 93.1%;
    --foreground: 36 9.8% 10%;
    --card: 40 42.9% 96.9%;
    --muted: 40 23.1% 90.2%;
    --muted-foreground: 35 7.4% 31.8%;
    --faint: 36 7.3% 40.2%;
    --selected: 40 22.4% 87.3%;
    --border: 40 23.8% 86.9%;
    --input: 39.1 19.6% 77.1%;
    --ring: 225 78.6% 54.1%;
    --primary: 222.9 67.5% 32.5%;
    --primary-foreground: 45 40% 98%;
    --accent: 221.8 64.7% 40%;
    --accent-soft: 218.2 73.3% 93.7%;
    --radius: 0.625rem;
  }
  * {
    @apply border-border;
    scrollbar-width: thin;
    scrollbar-color: hsl(var(--input)) transparent;
  }
  html, body, #root { min-height: 100%; }
  body {
    @apply m-0 bg-background text-foreground font-sans;
    font-size: 14px;
    line-height: 1.5;
    font-variant-numeric: tabular-nums;
    caret-color: hsl(var(--accent));
    -webkit-font-smoothing: antialiased;
    text-rendering: optimizeLegibility;
  }
  ::selection { background-color: hsl(var(--accent-soft)); color: hsl(var(--foreground)); }
  :focus-visible { outline: 2px solid hsl(var(--ring)); outline-offset: 2px; }
  ::-webkit-scrollbar { width: 10px; height: 10px; }
  ::-webkit-scrollbar-track { background: transparent; }
  ::-webkit-scrollbar-thumb {
    background-color: hsl(var(--input));
    border: 2px solid transparent;
    border-radius: 9999px;
    background-clip: content-box;
  }
  ::-webkit-scrollbar-thumb:hover { background-color: hsl(var(--faint)); }
  @media (prefers-reduced-motion: reduce) {
    *, *::before, *::after {
      animation-duration: 0.01ms !important;
      animation-iteration-count: 1 !important;
      transition-duration: 0.01ms !important;
      scroll-behavior: auto !important;
    }
  }
}

@layer utilities {
  @media (max-width: 1023.98px) {
    .font-serif { font-family: theme('fontFamily.sans'); }
  }
  @media (min-width: 1024px) {
    :root:not(.dark):not(.theme-cream) .font-serif { font-family: theme('fontFamily.sans'); }
  }
}`

/**
 * 构建默认皮肤（KW-01）：只认 `VITE_DEFAULT_SKIN=kiroween`，其他值一律白瓷（空串）。
 * 与 web/src/lib/skin.ts 的 `defaultSkin` 同一规则；存过的选择永远优先。
 */
function buildDefaultSkin(value: string | undefined): '' | 'kiroween' {
  return value === 'kiroween' ? 'kiroween' : ''
}

function shell(body: string, defaultSkin: '' | 'kiroween'): string {
  return `<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
    <meta name="theme-color" content="#F2EFE9" />
    <link rel="manifest" href="/manifest.webmanifest" />
    <link rel="icon" href="/brand/favicon.ico" sizes="any" />
    <link rel="icon" type="image/svg+xml" href="/brand/favicon.svg" />
    <link rel="apple-touch-icon" href="/brand/apple-touch-icon-180.png" />
    <meta name="mobile-web-app-capable" content="yes" />
    <meta name="apple-mobile-web-app-capable" content="yes" />
    <meta name="apple-mobile-web-app-title" content="归一" />
    <meta name="apple-mobile-web-app-status-bar-style" content="default" />
    <meta name="description" content="归一 Unifold —— 自托管多邮箱聚合与 AI Agent 安全网关" />
    <title>归一 Unifold</title>
    <script>try { var r = document.documentElement, s = localStorage.getItem('unifold.web.theme'); if (s === 'cream') r.classList.add('theme-cream'); if (s === 'light' || s === 'cream' || s === 'white') { r.classList.add('light') } else if (s === 'dark') { r.classList.add('dark') } else if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) { r.classList.add('dark') } } catch (e) {}</script>
    <script>(function () { var k = ${JSON.stringify(defaultSkin)}; try { var v = localStorage.getItem('unifold.web.skin'); if (v === 'kiroween' || v === 'porcelain') k = v } catch (e) {} if (k === 'kiroween') document.documentElement.setAttribute('data-theme', 'kiroween') })()</script>
  </head>
  <body>
    <div id="root"></div>
    <noscript>请启用 JavaScript 以使用归一 Unifold。</noscript>
${body}
  </body>
</html>
`
}

function appShell(defaultSkin: '' | 'kiroween'): Plugin {
  return {
    name: 'unifold-app-shell',
    resolveId(id) {
      return id === CSS_ID ? `\0${CSS_ID}` : null
    },
    load(id) {
      return id === `\0${CSS_ID}` ? CSS_CODE : null
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = req.url ?? '/'
        const wantsHtml = (req.headers.accept ?? '').includes('text/html')
        if (!wantsHtml || url.startsWith('/api') || url.includes('.')) {
          next()
          return
        }
        void server
          .transformIndexHtml(url, shell('    <script type="module" src="/src/App.tsx"></script>', defaultSkin))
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
      this.emitFile({ type: 'asset', fileName: 'index.html', source: shell(tags.join('\n'), defaultSkin) })
    },
  }
}

const WEB_DIR = fileURLToPath(new URL('.', import.meta.url))

export default defineConfig(({ mode }) => ({
  plugins: [react(), appShell(buildDefaultSkin(loadEnv(mode, WEB_DIR, 'VITE_').VITE_DEFAULT_SKIN))],
  css: {
    postcss: {
      plugins: [tailwindcss({ config: fileURLToPath(new URL('./tailwind.config.ts', import.meta.url)) })],
    },
  },
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8080',
        changeOrigin: false,
        configure: (proxy) => {
          proxy.on('proxyRes', (proxyRes, _req, res) => {
            if (String(proxyRes.headers['content-type'] ?? '').includes('text/event-stream') && !res.headersSent) {
              res.writeHead(proxyRes.statusCode ?? 200, proxyRes.headers)
              res.flushHeaders()
            }
          })
        },
      },
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    rollupOptions: { input: 'src/App.tsx' },
  },
}))
