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
    /* 首帧兜底：与 web/src/styles/porcelain.css 的浅色档保持一致（权威值只写在那里）。 */
    --background: 48 33.3% 97.1%;
    --foreground: 60 2.6% 7.6%;
    --card: 42.9 63.6% 97.8%;
    --muted: 41.1 42.2% 91.2%;
    --muted-foreground: 60 2.5% 23.3%;
    --faint: 42 5.5% 35.7%;
    --selected: 38.2 32.4% 86.7%;
    --border: 30 21.9% 87.5%;
    --input: 36.9 24.5% 79.2%;
    --ring: 15 52.3% 58%;
    --primary: 14 46.2% 43.7%;
    --primary-foreground: 40 100% 98.8%;
    --accent: 14.4 47.3% 43.1%;
    --accent-soft: 23.5 53.5% 91.6%;
    --radius: 0.5rem;
  }
  * {
    @apply border-border;
    scrollbar-width: thin;
    scrollbar-color: hsl(var(--input)) transparent;
  }
  html, body, #root { min-height: 100%; }
  body {
    @apply m-0 bg-background text-foreground font-sans;
    font-size: 14.5px;
    line-height: 1.6;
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
`

/**
 * 构建默认皮肤（KW-01）：只认 `VITE_DEFAULT_SKIN=kiroween`，其他值一律白瓷（空串）。
 * 与 web/src/lib/skin.ts 的 `defaultSkin` 同一规则；存过的选择永远优先。
 */
function buildDefaultSkin(value: string | undefined): '' | 'kiroween' {
  return value === 'kiroween' ? 'kiroween' : ''
}

type ShellLocale = 'zh-CN' | 'en-US'

/** 构建默认语言（与 web/src/lib/defaultLocale.ts 同一规则）：只认 `en-US`，其他一律 zh-CN。 */
function buildDefaultLocale(value: string | undefined): ShellLocale {
  return value === 'en-US' ? 'en-US' : 'zh-CN'
}

/** 首帧静态文案：标题、描述、noscript 按语言给出，与 packages/shared 的 app.brand 保持一致。 */
const SHELL_TEXT: Record<ShellLocale, { title: string; description: string; appleTitle: string; noscript: string }> = {
  'zh-CN': {
    title: '归一 Unifold',
    description: '归一 Unifold —— 自托管多邮箱聚合与 AI Agent 安全网关',
    appleTitle: '归一',
    noscript: '请启用 JavaScript 以使用归一 Unifold。',
  },
  'en-US': {
    title: 'Unifold',
    description: 'Unifold: self-hosted multi-mailbox aggregation and AI Agent security gateway',
    appleTitle: 'Unifold',
    noscript: 'Please enable JavaScript to use Unifold.',
  },
}

interface ShellDefaults {
  skin: '' | 'kiroween'
  locale: ShellLocale
}

function shell(body: string, defaults: ShellDefaults): string {
  const { skin: defaultSkin, locale } = defaults
  const text = SHELL_TEXT[locale]
  return `<!doctype html>
<html lang="${locale}">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
    <meta name="theme-color" content="#faf9f5" />
    <link rel="manifest" href="/manifest.webmanifest" />
    <link rel="icon" href="/brand/favicon.ico" sizes="any" />
    <link rel="icon" type="image/svg+xml" href="/brand/favicon.svg" />
    <link rel="apple-touch-icon" href="/brand/apple-touch-icon-180.png" />
    <meta name="mobile-web-app-capable" content="yes" />
    <meta name="apple-mobile-web-app-capable" content="yes" />
    <meta name="apple-mobile-web-app-title" content="${text.appleTitle}" />
    <meta name="apple-mobile-web-app-status-bar-style" content="default" />
    <meta name="description" content="${text.description}" />
    <title>${text.title}</title>
    <script>try { var r = document.documentElement, s = localStorage.getItem('unifold.web.theme'); if (s === 'cream') r.classList.add('theme-cream'); if (s === 'light' || s === 'cream' || s === 'white') { r.classList.add('light') } else if (s === 'dark') { r.classList.add('dark') } else if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) { r.classList.add('dark') } } catch (e) {}</script>
    <script>(function () { var k = ${JSON.stringify(defaultSkin)}; try { var v = localStorage.getItem('unifold.web.skin'); if (v === 'kiroween' || v === 'porcelain') k = v } catch (e) {} if (k === 'kiroween') document.documentElement.setAttribute('data-theme', 'kiroween') })()</script>
    <script>(function () { var d = ${JSON.stringify(locale)}, l = d, s = null; try { s = localStorage.getItem('unifold.locale') } catch (e) {} if (s === 'zh-CN' || s === 'en-US') l = s; else if (s === 'system') { l = 'zh-CN'; var langs = navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language || '']; for (var i = 0; i < langs.length; i++) { var tag = String(langs[i] || '').trim().toLowerCase(); if (tag) { l = tag.indexOf('zh') === 0 ? 'zh-CN' : 'en-US'; break } } } var titles = { 'zh-CN': '归一 Unifold', 'en-US': 'Unifold' }; document.documentElement.lang = l; document.title = titles[l] })()</script>
  </head>
  <body>
    <div id="root"></div>
    <noscript>${text.noscript}</noscript>
${body}
  </body>
</html>
`
}

function appShell(defaults: ShellDefaults): Plugin {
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
          .transformIndexHtml(url, shell('    <script type="module" src="/src/App.tsx"></script>', defaults))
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
      this.emitFile({ type: 'asset', fileName: 'index.html', source: shell(tags.join('\n'), defaults) })
    },
  }
}

const WEB_DIR = fileURLToPath(new URL('.', import.meta.url))

function shellDefaults(env: Record<string, string>): ShellDefaults {
  return { skin: buildDefaultSkin(env.VITE_DEFAULT_SKIN), locale: buildDefaultLocale(env.VITE_DEFAULT_LOCALE) }
}

export default defineConfig(({ mode }) => ({
  plugins: [react(), appShell(shellDefaults(loadEnv(mode, WEB_DIR, 'VITE_')))],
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
