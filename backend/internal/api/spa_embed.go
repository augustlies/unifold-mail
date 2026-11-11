package api

import (
	"bytes"
	"embed"
	"io"
	"io/fs"
	"net/http"
	"path"
	"strings"
	"time"
)

// The web UI is a static single-page application built by Vite into web/dist.
// `make build` copies that directory to ./dist next to this file, so the whole
// product ships as one Go binary (AGENTS.md 铁律 2: no separate static server).
//
// The embed pattern is "*" rather than "dist" on purpose: go:embed rejects a
// pattern that matches nothing, which would break `go test ./...` on a fresh
// checkout before the frontend has ever been built. With "*" this package
// always compiles; when ./dist is absent the handler answers with a short
// "frontend not built" page instead of pretending the app is ready.
//
//go:embed *
var embeddedSPA embed.FS

const (
	spaDistDir  = "dist"
	spaIndex    = "index.html"
	spaAssetDir = "assets/"
	spaSWFile   = "sw.js"
)

// spaContentTypes pins the Content-Type of the PWA files we ship. The container
// image has no /etc/mime.types and Go's built-in table does not know
// .webmanifest, so the type is decided here instead of by the OS.
var spaContentTypes = map[string]string{
	".webmanifest": "application/manifest+json",
	".js":          "text/javascript; charset=utf-8",
	".mjs":         "text/javascript; charset=utf-8",
	".css":         "text/css; charset=utf-8",
	".json":        "application/json",
	".svg":         "image/svg+xml",
	".png":         "image/png",
	".ico":         "image/x-icon",
	".webp":        "image/webp",
	".woff2":       "font/woff2",
	".txt":         "text/plain; charset=utf-8",
}

const notBuiltPage = `<!doctype html>
<html lang="zh-CN">
  <head><meta charset="UTF-8" /><title>归一 Unifold</title></head>
  <body style="font-family:system-ui,sans-serif;margin:3rem auto;max-width:40rem;line-height:1.7">
    <h1>前端资源未打包 / Frontend not bundled</h1>
    <p>这个二进制里没有 <code>web/dist</code> 产物。请先在仓库根目录执行 <code>make build</code>，
    它会把前端构建结果复制到 <code>backend/internal/api/dist</code> 并重新编译。</p>
    <p>The SPA was not embedded in this binary. Run <code>make build</code> at the repository
    root to build the frontend and rebuild the binary.</p>
  </body>
</html>
`

// NewSPAHandler wraps the API router with the embedded frontend. Paths under
// /api and /mcp are forwarded untouched; every other GET/HEAD request is
// served from the embedded build, falling back to index.html so client-side
// routes (for example /accounts) survive a full page reload.
func NewSPAHandler(next http.Handler) http.Handler {
	handler := &spaHandler{next: next}
	if sub, err := fs.Sub(embeddedSPA, spaDistDir); err == nil {
		if _, err := fs.Stat(sub, spaIndex); err == nil {
			handler.files = sub
		}
	}
	return handler
}

type spaHandler struct {
	files fs.FS // nil when the frontend was not built into this binary
	next  http.Handler
}

func (h *spaHandler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if isBackendPath(r.URL.Path) {
		h.next.ServeHTTP(w, r)
		return
	}
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		w.Header().Set("Allow", "GET, HEAD")
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	if h.files == nil {
		h.serveNotBuilt(w, r)
		return
	}

	name := strings.TrimPrefix(path.Clean(r.URL.Path), "/")
	if name == "" || name == "." {
		h.serveIndex(w, r)
		return
	}

	info, err := fs.Stat(h.files, name)
	switch {
	case err == nil && !info.IsDir():
		h.serveFile(w, r, name)
	case err == nil && info.IsDir():
		// Directories other than the root have no index of their own.
		http.NotFound(w, r)
	case path.Ext(name) != "":
		// A missing asset must 404 instead of returning the HTML shell.
		http.NotFound(w, r)
	default:
		// Unknown client-side route: hand back the shell and let the router work.
		h.serveIndex(w, r)
	}
}

// isBackendPath reports whether the path belongs to the JSON API or MCP, both
// of which must never be answered with index.html.
func isBackendPath(p string) bool {
	for _, prefix := range []string{"/api", "/mcp"} {
		if p == prefix || strings.HasPrefix(p, prefix+"/") {
			return true
		}
	}
	return false
}

func (h *spaHandler) serveFile(w http.ResponseWriter, r *http.Request, name string) {
	data, err := fs.ReadFile(h.files, name)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	if strings.HasPrefix(name, spaAssetDir) {
		// Vite fingerprints every file under assets/, so it is immutable.
		w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
	} else {
		w.Header().Set("Cache-Control", "no-cache")
	}
	if name == spaSWFile {
		// The service worker must be revalidated on every load and is allowed to
		// control the whole origin, not just its own directory.
		w.Header().Set("Cache-Control", "no-cache")
		w.Header().Set("Service-Worker-Allowed", "/")
	}
	if ct, ok := spaContentTypes[strings.ToLower(path.Ext(name))]; ok {
		w.Header().Set("Content-Type", ct)
	}
	serveEmbedded(w, r, name, data)
}

func (h *spaHandler) serveIndex(w http.ResponseWriter, r *http.Request) {
	data, err := fs.ReadFile(h.files, spaIndex)
	if err != nil {
		h.serveNotBuilt(w, r)
		return
	}
	w.Header().Set("Cache-Control", "no-cache")
	serveEmbedded(w, r, spaIndex, data)
}

func (h *spaHandler) serveNotBuilt(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusServiceUnavailable)
	if r.Method == http.MethodHead {
		return
	}
	_, _ = io.WriteString(w, notBuiltPage)
}

func serveEmbedded(w http.ResponseWriter, r *http.Request, name string, data []byte) {
	w.Header().Set("X-Content-Type-Options", "nosniff")
	http.ServeContent(w, r, name, time.Time{}, bytes.NewReader(data))
}
