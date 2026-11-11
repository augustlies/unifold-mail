import react from '@vitejs/plugin-react'
import tailwindcss from 'tailwindcss'
import { defineConfig, type Plugin } from 'vite'

// 前端只有一个入口 App.tsx：HTML 外壳与 Tailwind 入口样式都由本插件在内存中提供，
// 因此 web/ 下不再需要 index.html / index.css / tsconfig.json 等额外文件
// （M1.md 要求单个小任务改动文件数 ≤ 5，详见本次提交说明）。
const CSS_ID = 'virtual:unifold.css'

const CSS_CODE = `@tailwind base;
@tailwind components;
@tailwind utilities;

@layer base {
  html,
  body,
  #root {
    min-height: 100%;
  }

  body {
    margin: 0;
    background-color: #f8fafc;
    color: #0f172a;
    font-family: "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei",
      "Noto Sans SC", system-ui, -apple-system, "Segoe UI", sans-serif;
    -webkit-font-smoothing: antialiased;
    text-rendering: optimizeLegibility;
  }

  :focus-visible {
    outline: 2px solid #4f46e5;
    outline-offset: 2px;
  }
}`

function shell(body: string): string {
  return `<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
    <meta name="theme-color" content="#4f46e5" />
    <link rel="manifest" href="/manifest.webmanifest" />
    <link rel="icon" type="image/svg+xml" href="/icons/icon.svg" />
    <link rel="apple-touch-icon" href="/icons/apple-touch-icon.png" />
    <meta name="mobile-web-app-capable" content="yes" />
    <meta name="apple-mobile-web-app-capable" content="yes" />
    <meta name="apple-mobile-web-app-title" content="归一" />
    <meta name="apple-mobile-web-app-status-bar-style" content="default" />
    <meta
      name="description"
      content="归一 Unifold —— 自托管多邮箱聚合与 AI Agent 安全网关"
    />
    <title>归一 Unifold</title>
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
      plugins: [tailwindcss({ content: ['./src/**/*.{ts,tsx}'] })],
    },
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
