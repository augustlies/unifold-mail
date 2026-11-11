//go:build !race

package api_test

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"runtime"
	"sync"
	"testing"
	"time"
)

// M5-T06b: the whole stack (ten accounts, twenty IMAP connections, 5,000
// zstd bodies) must answer twenty concurrent searches and stream one 20MB
// attachment while the Go heap stays under 120MB, and shut down without
// leaking goroutines. The race detector inflates memory, so the build tag
// keeps this file out of `go test -race` (make test).

const (
	memoryHeapBudget      = 120 << 20
	memorySeedPerAccount  = 500
	memorySearchWorkers   = 20
	memoryGoroutineSlack  = 5
	memoryGoroutineWindow = 5 * time.Second
	memorySampleInterval  = 5 * time.Millisecond
)

// memorySearchQueries alternate between the FTS5 path (≥3 runes) and the
// short-query scan (1–2 runes); the expected engine is checked per response.
var memorySearchQueries = []struct{ q, engine string }{
	{"增值税发票", "fts"},
	{"会议", "scan"},
	{"quarterly finance", "fts"},
	{"税", "scan"},
	{"服务器维护", "fts"},
	{"合同", "scan"},
	{"interview", "fts"},
	{"纪要", "scan"},
}

func TestMemoryFootprintUnder1GBLimit(t *testing.T) {
	if testing.Short() {
		t.Skip("memory footprint test skipped in -short mode")
	}
	baseline := runtime.NumGoroutine()
	started := time.Now()
	var peak runtime.MemStats

	// The subtest owns every server, connection and database: its cleanups
	// run when it returns, so the goroutine check below sees a closed stack.
	t.Run("load", func(t *testing.T) {
		env := newMemoryLoadEnv(t)
		seeded := seedMemoryMessages(t, env, memorySeedPerAccount)
		if want := memoryLoadAccounts * memorySeedPerAccount; seeded != want {
			t.Fatalf("seeded %d messages, want %d", seeded, want)
		}
		runtime.GC()
		stop := startHeapSampler(memorySampleInterval)

		errs := make(chan error, memorySearchWorkers)
		var wg sync.WaitGroup
		for i := 0; i < memorySearchWorkers; i++ {
			wg.Add(1)
			go func(i int) {
				defer wg.Done()
				errs <- env.memorySearch(memorySearchQueries[i%len(memorySearchQueries)])
			}(i)
		}
		downloaded := env.streamAttachmentDownload(t)
		wg.Wait()
		close(errs)
		peak = stop()
		for err := range errs {
			if err != nil {
				t.Error(err)
			}
		}
		t.Logf("seeded=%d downloaded=%d bytes searches=%d", seeded, downloaded, memorySearchWorkers)
	})
	if t.Failed() {
		return
	}

	t.Logf("peak HeapAlloc=%.1fMB Sys=%.1fMB elapsed=%s",
		float64(peak.HeapAlloc)/(1<<20), float64(peak.Sys)/(1<<20), time.Since(started).Round(time.Millisecond))
	if peak.HeapAlloc >= memoryHeapBudget {
		t.Errorf("peak HeapAlloc = %d bytes, want < %d", peak.HeapAlloc, memoryHeapBudget)
	}

	deadline := time.Now().Add(memoryGoroutineWindow)
	current := runtime.NumGoroutine()
	for current > baseline+memoryGoroutineSlack && time.Now().Before(deadline) {
		time.Sleep(50 * time.Millisecond)
		current = runtime.NumGoroutine()
	}
	t.Logf("goroutines baseline=%d after shutdown=%d", baseline, current)
	if current > baseline+memoryGoroutineSlack {
		buf := make([]byte, 1<<20)
		n := runtime.Stack(buf, true)
		t.Errorf("goroutines = %d, want ≤ %d after shutdown\n%s",
			current, baseline+memoryGoroutineSlack, buf[:n])
	}
}

// memorySearch runs one GET /api/v1/messages?q= over the live server. It
// returns an error instead of failing the test because it runs off the test
// goroutine.
func (env *memoryLoadEnv) memorySearch(query struct{ q, engine string }) error {
	server := env.liveServer()
	req, err := http.NewRequest(http.MethodGet,
		server.URL+"/api/v1/messages?q="+url.QueryEscape(query.q), nil)
	if err != nil {
		return err
	}
	for name, value := range env.cookies {
		if value != "" {
			req.AddCookie(&http.Cookie{Name: name, Value: value})
		}
	}
	resp, err := server.Client().Do(req)
	if err != nil {
		return fmt.Errorf("search %q: %w", query.q, err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("search %q: status %d", query.q, resp.StatusCode)
	}
	var envelope struct {
		Data struct {
			Messages []json.RawMessage `json:"messages"`
			Engine   string            `json:"engine"`
		} `json:"data"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&envelope); err != nil {
		return fmt.Errorf("search %q: decode: %w", query.q, err)
	}
	if envelope.Data.Engine != query.engine {
		return fmt.Errorf("search %q: engine %q, want %q", query.q, envelope.Data.Engine, query.engine)
	}
	if len(envelope.Data.Messages) == 0 {
		return fmt.Errorf("search %q: no hits", query.q)
	}
	return nil
}
