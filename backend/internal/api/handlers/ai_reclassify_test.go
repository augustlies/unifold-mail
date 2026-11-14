package handlers_test

import (
	"context"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

func seedReclassifyMessage(t *testing.T, f *mailFixture, id, subject string, receivedAt int64) {
	t.Helper()
	ctx := context.Background()
	_, err := f.repo.InsertMessage(ctx, f.userID, repository.MessageHeader{
		ID: id, ThreadID: "thr-" + id, AccountID: f.account.ID, FolderID: f.inbox.ID, RemoteUID: 100 + int64(len(id)),
		Subject: subject, FromAddress: "a@example.com", ReceivedAt: receivedAt,
	})
	if err != nil {
		t.Fatalf("InsertMessage: %v", err)
	}
}

func TestAIReclassifyEstimateNotCapped(t *testing.T) {
	f := newMailFixture(t)
	now := time.Now().UnixMilli()
	seedReclassifyMessage(t, f, "m1", "Recent", now-2*24*3600*1000)
	seedReclassifyMessage(t, f, "m2", "Old", now-40*24*3600*1000)

	f.data(aiCall(f, http.MethodPut, "/api/v1/ai/settings", `{"daily_limit":1}`, "", false), http.StatusOK)
	recordAIUsage(t, f, 6000)

	data7d := f.data(aiCall(f, http.MethodGet, "/api/v1/ai/reclassify/estimate?range=7d", "", "", false), http.StatusOK)
	if data7d["messages"] != float64(1) || data7d["calls"] != float64(1) || data7d["days_needed"] != float64(1) ||
		data7d["daily_limit"] != float64(0) || data7d["remaining_today"] != float64(1) {
		t.Fatalf("unexpected 7d estimate: %v", data7d)
	}

	dataAll := f.data(aiCall(f, http.MethodGet, "/api/v1/ai/reclassify/estimate?range=all", "", "", false), http.StatusOK)
	if dataAll["messages"] != float64(2) || dataAll["calls"] != float64(2) || dataAll["days_needed"] != float64(1) ||
		dataAll["daily_limit"] != float64(0) || dataAll["remaining_today"] != float64(2) {
		t.Fatalf("unexpected all estimate: %v", dataAll)
	}
}

func TestAIReclassifyNotConfigured409(t *testing.T) {
	f := newMailFixture(t)
	rec := aiCall(f, http.MethodPost, "/api/v1/ai/reclassify", `{"range":"all"}`, "", false)
	if rec.Code != http.StatusConflict || !strings.Contains(rec.Body.String(), "AI_NOT_CONFIGURED") {
		t.Fatalf("expected 409 AI_NOT_CONFIGURED, got %d %s", rec.Code, rec.Body.String())
	}
}

func TestAIReclassifyLifecycleAndAudit(t *testing.T) {
	f := newMailFixture(t)
	srv := newFakeAIServer(t)
	seedReclassifyMessage(t, f, "m1", "SECRET_SUBJECT_DO_NOT_LOG", time.Now().UnixMilli())
	configureBoth(f, srv)

	// Initially none.
	data := f.data(aiCall(f, http.MethodGet, "/api/v1/ai/reclassify", "", "", false), http.StatusOK)
	if data["status"] != "none" {
		t.Fatalf("expected none, got %v", data)
	}

	// Start -> 202.
	data = f.data(aiCall(f, http.MethodPost, "/api/v1/ai/reclassify", `{"range":"7d"}`, "", false), http.StatusAccepted)
	if data["status"] != "running" {
		t.Fatalf("expected running, got %v", data)
	}

	// Duplicate start -> 409 AI_RECLASSIFY_RUNNING.
	rec := aiCall(f, http.MethodPost, "/api/v1/ai/reclassify", `{"range":"7d"}`, "", false)
	if rec.Code != http.StatusConflict || !strings.Contains(rec.Body.String(), "AI_RECLASSIFY_RUNNING") {
		t.Fatalf("expected 409 AI_RECLASSIFY_RUNNING, got %d %s", rec.Code, rec.Body.String())
	}

	// Stop -> 204.
	rec = aiCall(f, http.MethodDelete, "/api/v1/ai/reclassify", "", "", false)
	if rec.Code != http.StatusNoContent {
		t.Fatalf("expected 204, got %d %s", rec.Code, rec.Body.String())
	}

	// Status -> stopped.
	data = f.data(aiCall(f, http.MethodGet, "/api/v1/ai/reclassify", "", "", false), http.StatusOK)
	if data["status"] != "stopped" {
		t.Fatalf("expected stopped, got %v", data)
	}

	// Audit logs must not contain email content.
	logs, err := f.repo.ListAuditLogs(context.Background(), f.userID, 20, 0)
	if err != nil {
		t.Fatalf("ListAuditLogs: %v", err)
	}
	var sawStart, sawStop bool
	for _, l := range logs {
		if strings.Contains(l.DetailJSON, "SECRET_SUBJECT_DO_NOT_LOG") {
			t.Fatalf("audit log leaked email content: %s", l.DetailJSON)
		}
		if l.Action == "ai.reclassify_started" {
			sawStart = true
		}
		if l.Action == "ai.reclassify_stopped" {
			sawStop = true
		}
	}
	if !sawStart || !sawStop {
		t.Fatalf("missing audit logs: start=%v stop=%v", sawStart, sawStop)
	}
}

func TestAIReclassifyAuthAndCSRF(t *testing.T) {
	f := newMailFixture(t)
	if rec := aiCall(f, http.MethodGet, "/api/v1/ai/reclassify", "", "gy_pat_fake", false); rec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 for agent token, got %d", rec.Code)
	}
	if rec := aiCall(f, http.MethodPost, "/api/v1/ai/reclassify", `{"range":"all"}`, "", true); rec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for missing CSRF on POST, got %d", rec.Code)
	}
	if rec := aiCall(f, http.MethodDelete, "/api/v1/ai/reclassify", "", "", true); rec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for missing CSRF on DELETE, got %d", rec.Code)
	}
}
