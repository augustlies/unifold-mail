package handlers

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// TestAISpecOperationsMatchRoutes locks docs/openapi.yaml to the AI routes.
func TestAISpecOperationsMatchRoutes(t *testing.T) {
	lines := specLines(t)
	mux := http.NewServeMux()
	NewAIHandler(nil, nil, nil, nil).RegisterProtected(mux)
	cases := []struct{ path, method, operationID string }{
		{"/api/v1/ai/providers", "get", "listAIProviders"},
		{"/api/v1/ai/settings", "get", "getAISettings"},
		{"/api/v1/ai/settings", "put", "updateAISettings"},
		{"/api/v1/ai/settings", "delete", "deleteAISettings"},
		{"/api/v1/ai/settings/test", "post", "testAISettings"},
		{"/api/v1/messages/{id}/translate", "post", "translateMessage"},
	}
	for _, tc := range cases {
		op := strings.Join(specOperation(t, lines, tc.path, tc.method), "\n")
		for _, want := range []string{"operationId: " + tc.operationID, "tags: [ai]"} {
			if !strings.Contains(op, want) {
				t.Fatalf("%s %s: spec lacks %q", tc.method, tc.path, want)
			}
		}
		concrete := strings.Replace(tc.path, "{id}", "msg-1", 1)
		req := httptest.NewRequest(strings.ToUpper(tc.method), concrete, nil)
		if _, pattern := mux.Handler(req); pattern != strings.ToUpper(tc.method)+" "+tc.path {
			t.Fatalf("%s %s: router pattern %q", tc.method, tc.path, pattern)
		}
	}
	for _, code := range []string{"INVALID_AI_SETTINGS", "AI_UPSTREAM_ERROR", "AI_NOT_CONFIGURED", "AI_DAILY_LIMIT"} {
		if !strings.Contains(strings.Join(lines, "\n"), code) {
			t.Fatalf("spec does not document %s", code)
		}
	}
}
