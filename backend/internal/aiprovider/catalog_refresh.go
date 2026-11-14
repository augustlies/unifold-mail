package aiprovider

import (
	"context"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"time"
)

const (
	defaultCatalogRefreshInterval = 24 * time.Hour
	defaultCatalogInitialDelay    = time.Minute
	catalogFetchTimeout           = 30 * time.Second
	catalogMaxResponseBytes       = 32 << 20 // 32 MiB
)

// CatalogRefresher periodically fetches an updated models.dev catalog JSON
// and replaces the in-memory catalog on success. On any failure it logs a
// warning (host and error category only) and keeps the existing catalog.
type CatalogRefresher struct {
	URL      string
	HTTP     *http.Client
	Interval time.Duration

	initialDelay time.Duration // defaults to 1m; overridden in tests
}

// Run waits 1 minute after startup, fetches once, and then refreshes every
// Interval (default 24h) until ctx is canceled.
func (r *CatalogRefresher) Run(ctx context.Context) {
	if r.URL == "" {
		return
	}
	delay := r.initialDelay
	if delay <= 0 {
		delay = defaultCatalogInitialDelay
	}
	interval := r.Interval
	if interval <= 0 {
		interval = defaultCatalogRefreshInterval
	}

	timer := time.NewTimer(delay)
	defer timer.Stop()

	for {
		select {
		case <-ctx.Done():
			return
		case <-timer.C:
			r.refreshOnce(ctx)
			timer.Reset(interval)
		}
	}
}

func (r *CatalogRefresher) refreshOnce(ctx context.Context) {
	host := catalogURLHost(r.URL)
	reqCtx, cancel := context.WithTimeout(ctx, catalogFetchTimeout)
	defer cancel()

	req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, r.URL, nil)
	if err != nil {
		slog.Warn("aiprovider: catalog refresh failed", "host", host, "reason", "invalid_request")
		return
	}
	req.Header.Set("Accept", "application/json")

	client := r.HTTP
	if client == nil {
		client = &http.Client{Timeout: catalogFetchTimeout}
	}
	resp, err := client.Do(req)
	if err != nil {
		slog.Warn("aiprovider: catalog refresh failed", "host", host, "reason", "request_error")
		return
	}
	defer resp.Body.Close()

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		slog.Warn("aiprovider: catalog refresh failed", "host", host, "reason", fmt.Sprintf("http_%d", resp.StatusCode))
		return
	}

	raw, err := io.ReadAll(io.LimitReader(resp.Body, catalogMaxResponseBytes+1))
	if err != nil {
		slog.Warn("aiprovider: catalog refresh failed", "host", host, "reason", "read_error")
		return
	}
	if len(raw) > catalogMaxResponseBytes {
		slog.Warn("aiprovider: catalog refresh failed", "host", host, "reason", "response_too_large")
		return
	}

	cat, err := ConvertModelsDev(raw)
	if err != nil {
		slog.Warn("aiprovider: catalog refresh failed", "host", host, "reason", "parse_error")
		return
	}
	cat.Source = r.URL
	cat.GeneratedAt = time.Now().UTC().Format(time.RFC3339)
	SetCatalog(cat)
}

func catalogURLHost(rawURL string) string {
	u, err := url.Parse(rawURL)
	if err != nil || u.Host == "" {
		return "unknown"
	}
	return u.Host
}
