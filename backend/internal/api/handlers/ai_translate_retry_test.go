package handlers_test

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
)

// TestAITranslateHTML_RetriesOnceOnUnreadableModelReply: a small model that
// answers a batch with broken JSON gets one retry instead of failing the
// whole translation.
func TestAITranslateHTML_RetriesOnceOnUnreadableModelReply(t *testing.T) {
	f := newMailFixture(t)
	var calls int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.ReadAll(r.Body)
		content := `Sorry, here it is: {"subject":"译:Hi","segments":{"1":"译:Hello world"}}`
		if atomic.AddInt32(&calls, 1) == 1 {
			content = `{"subject":"译:Hi","segments":` // truncated JSON
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"choices": []map[string]any{{"message": map[string]any{"content": content}}},
		})
	}))
	t.Cleanup(srv.Close)
	configureTranslateOpenAI(f, srv.URL, 50)

	f.reader.detail.Message.Subject = "Hi"
	f.reader.detail.BodyPlain = ""
	f.reader.detail.BodyHTML = `<p>Hello world</p>`
	rec := aiCall(f, http.MethodPost, "/api/v1/messages/"+f.message.ID+"/translate", `{"target_locale":"zh-CN"}`, "", false)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d: %s", rec.Code, rec.Body.String())
	}
	if !strings.Contains(rec.Body.String(), "译:Hello world") {
		t.Fatalf("translation missing: %s", rec.Body.String())
	}
	if got := atomic.LoadInt32(&calls); got != 2 {
		t.Fatalf("upstream calls = %d, want 2 (one retry)", got)
	}
}
