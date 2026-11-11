package api

import (
	"io/fs"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"
)

// newSPAPWAHandler builds the SPA handler over an in-memory build so the PWA
// headers can be asserted without running `make build` first.
func newSPAPWAHandler(t *testing.T) http.Handler {
	t.Helper()
	files := fstest.MapFS{
		"index.html":             &fstest.MapFile{Data: []byte("<!doctype html><title>归一</title>")},
		"manifest.webmanifest":   &fstest.MapFile{Data: []byte(`{"name":"归一 Unifold"}`)},
		"sw.js":                  &fstest.MapFile{Data: []byte("self.addEventListener('install',()=>{})")},
		"assets/index-abc123.js": &fstest.MapFile{Data: []byte("console.log(1)")},
		"icons/icon.svg":         &fstest.MapFile{Data: []byte("<svg xmlns='http://www.w3.org/2000/svg'/>")},
	}
	next := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusTeapot)
		_, _ = w.Write([]byte(`{"from":"backend"}`))
	})
	return &spaHandler{files: fs.FS(files), next: next}
}

func spaPWAGet(t *testing.T, h http.Handler, path string) *httptest.ResponseRecorder {
	t.Helper()
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, path, nil))
	return rec
}

func TestSPAPWAWebmanifestContentType(t *testing.T) {
	rec := spaPWAGet(t, newSPAPWAHandler(t), "/manifest.webmanifest")
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200", rec.Code)
	}
	if got := rec.Header().Get("Content-Type"); got != "application/manifest+json" {
		t.Fatalf("Content-Type = %q, want application/manifest+json", got)
	}
	if got := rec.Header().Get("X-Content-Type-Options"); got != "nosniff" {
		t.Fatalf("X-Content-Type-Options = %q, want nosniff", got)
	}
	if !strings.Contains(rec.Body.String(), "归一 Unifold") {
		t.Fatalf("body = %q, want the manifest bytes", rec.Body.String())
	}
}

func TestSPAPWAServiceWorkerHeaders(t *testing.T) {
	rec := spaPWAGet(t, newSPAPWAHandler(t), "/sw.js")
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200", rec.Code)
	}
	if got := rec.Header().Get("Cache-Control"); got != "no-cache" {
		t.Fatalf("Cache-Control = %q, want no-cache", got)
	}
	if got := rec.Header().Get("Service-Worker-Allowed"); got != "/" {
		t.Fatalf("Service-Worker-Allowed = %q, want /", got)
	}
	if got := rec.Header().Get("Content-Type"); !strings.HasPrefix(got, "text/javascript") {
		t.Fatalf("Content-Type = %q, want text/javascript", got)
	}
}

func TestSPAPWAAssetsStayImmutable(t *testing.T) {
	rec := spaPWAGet(t, newSPAPWAHandler(t), "/assets/index-abc123.js")
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200", rec.Code)
	}
	if got := rec.Header().Get("Cache-Control"); got != "public, max-age=31536000, immutable" {
		t.Fatalf("Cache-Control = %q, want immutable", got)
	}
	if got := rec.Header().Get("Service-Worker-Allowed"); got != "" {
		t.Fatalf("Service-Worker-Allowed = %q, want empty for assets", got)
	}
	if got := rec.Header().Get("Content-Type"); !strings.HasPrefix(got, "text/javascript") {
		t.Fatalf("Content-Type = %q, want text/javascript", got)
	}
}

func TestSPAPWAIconContentType(t *testing.T) {
	rec := spaPWAGet(t, newSPAPWAHandler(t), "/icons/icon.svg")
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200", rec.Code)
	}
	if got := rec.Header().Get("Content-Type"); got != "image/svg+xml" {
		t.Fatalf("Content-Type = %q, want image/svg+xml", got)
	}
	if got := rec.Header().Get("Cache-Control"); got != "no-cache" {
		t.Fatalf("Cache-Control = %q, want no-cache", got)
	}
}

func TestSPAPWABackendPathsStillForwarded(t *testing.T) {
	h := newSPAPWAHandler(t)
	for _, path := range []string{"/api/v1/system/health", "/mcp", "/mcp/sse"} {
		rec := spaPWAGet(t, h, path)
		if rec.Code != http.StatusTeapot {
			t.Fatalf("%s: status = %d, want 418 from the backend", path, rec.Code)
		}
		if !strings.Contains(rec.Body.String(), `"from":"backend"`) {
			t.Fatalf("%s: body = %q, want the backend response", path, rec.Body.String())
		}
	}
}

func TestSPAPWAClientRouteFallsBackToShell(t *testing.T) {
	rec := spaPWAGet(t, newSPAPWAHandler(t), "/security")
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200", rec.Code)
	}
	if !strings.Contains(rec.Body.String(), "<title>归一</title>") {
		t.Fatalf("body = %q, want the HTML shell", rec.Body.String())
	}
	if got := rec.Header().Get("Content-Type"); !strings.HasPrefix(got, "text/html") {
		t.Fatalf("Content-Type = %q, want text/html", got)
	}
}
