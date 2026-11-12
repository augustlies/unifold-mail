package handlers

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/unifold-project/unifold/backend/internal/db/repository"
	"github.com/unifold-project/unifold/backend/internal/smtpengine"
)

type asyncStubSender struct {
	fn func(ctx context.Context, userID string, req smtpengine.SendRequest) (*smtpengine.SendResult, error)
}

func (s asyncStubSender) SendEmail(ctx context.Context, userID string, req smtpengine.SendRequest) (*smtpengine.SendResult, error) {
	return s.fn(ctx, userID, req)
}

func TestApproveAsyncReturns202BeforeSlowSMTPAndUpdatesSentAt(t *testing.T) {
	f := newApprovalSendFixture(t)
	release := make(chan struct{})
	f.approval.Sender = &AgentSendService{
		Sender: asyncStubSender{
			fn: func(ctx context.Context, _ string, _ smtpengine.SendRequest) (*smtpengine.SendResult, error) {
				select {
				case <-release:
				case <-time.After(5 * time.Second):
					return nil, errors.New("timed out waiting for release")
				}
				return &smtpengine.SendResult{MessageID: "<async-1@example.org>", Raw: []byte("raw")}, nil
			},
		},
		SentCopy: f.sentCopy,
		Accounts: f.repo,
	}
	subCtx, cancelSub := context.WithCancel(context.Background())
	defer cancelSub()
	sub := f.hub.Subscribe(subCtx, f.userID)

	id := f.queued()
	start := time.Now()
	rec := f.approve(f.session(f.userID), id)
	elapsed := time.Since(start)
	if rec.Code != http.StatusAccepted {
		close(release)
		t.Fatalf("approve = %d, want 202: %s", rec.Code, rec.Body.String())
	}
	if elapsed >= time.Second {
		close(release)
		t.Fatalf("approve took %v, want < 1s", elapsed)
	}
	data, _ := decodeBody(t, rec)
	if data["status"] != repository.ApprovalStatusApprovedSent {
		close(release)
		t.Fatalf("approve status = %v, want approved_sent", data["status"])
	}
	if sentAt, _ := data["sent_at"].(float64); sentAt != 0 {
		close(release)
		t.Fatalf("202 response sent_at = %v, want 0 while sending", sentAt)
	}
	if stored := f.load(id); stored.SentAt != 0 || stored.ReviewedAt == 0 {
		close(release)
		t.Fatalf("stored before SMTP finishes = %+v", stored)
	}

	close(release)
	frame := waitEvent(t, sub.Frames, TypeApprovalApproved)
	if !strings.Contains(frame, id) || !strings.Contains(frame, "message_id") {
		t.Fatalf("approval.approved frame = %s", frame)
	}
	stored := f.load(id)
	if stored.Status != repository.ApprovalStatusApprovedSent || stored.SentAt == 0 || stored.SentAt < stored.ReviewedAt {
		t.Fatalf("stored after send = %+v, want sent_at >= reviewed_at", stored)
	}
}

func TestApproveAsyncSMTPFailureMarksFailedAndAudits(t *testing.T) {
	f := newApprovalSendFixture(t)
	f.approval.Sender = &AgentSendService{
		Sender: asyncStubSender{
			fn: func(context.Context, string, smtpengine.SendRequest) (*smtpengine.SendResult, error) {
				return nil, errors.New("550 mailbox unavailable")
			},
		},
		SentCopy: f.sentCopy,
		Accounts: f.repo,
	}
	subCtx, cancelSub := context.WithCancel(context.Background())
	defer cancelSub()
	sub := f.hub.Subscribe(subCtx, f.userID)

	id := f.queued()
	rec := f.approve(f.session(f.userID), id)
	if rec.Code != http.StatusAccepted {
		t.Fatalf("approve = %d, want 202: %s", rec.Code, rec.Body.String())
	}
	frame := waitEvent(t, sub.Frames, TypeApprovalFailed)
	if !strings.Contains(frame, id) || !strings.Contains(frame, "550 mailbox unavailable") {
		t.Fatalf("approval.failed frame = %s", frame)
	}
	stored := f.load(id)
	if stored.Status != repository.ApprovalStatusFailed || stored.SentAt != 0 ||
		!strings.Contains(stored.ErrorMessage, "550 mailbox unavailable") {
		t.Fatalf("stored after failure = %+v", stored)
	}
	var audited bool
	for _, entry := range f.auditActions() {
		if entry.Action == "approval.approve_failed" && entry.TargetID == id {
			audited = true
			break
		}
	}
	if !audited {
		t.Fatal("missing approval.approve_failed audit log")
	}
}

func TestApproveAsyncConcurrentOnlyOne202AndOneSend(t *testing.T) {
	f := newApprovalSendFixture(t)
	id := f.queued()
	session := f.session(f.userID)

	var wg sync.WaitGroup
	codes := make(chan int, 2)
	for i := 0; i < 2; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			codes <- f.approve(session, id).Code
		}()
	}
	wg.Wait()
	close(codes)

	var accepted, conflict int
	for code := range codes {
		switch code {
		case http.StatusAccepted:
			accepted++
		case http.StatusConflict:
			conflict++
		}
	}
	if accepted != 1 || conflict != 1 {
		t.Fatalf("concurrent codes: accepted=%d conflict=%d, want 1 and 1", accepted, conflict)
	}
	for deadline := time.Now().Add(5 * time.Second); time.Now().Before(deadline); time.Sleep(10 * time.Millisecond) {
		if f.smtp.SentCount() >= 1 && f.load(id).SentAt != 0 {
			break
		}
	}
	if f.smtp.SentCount() != 1 {
		t.Fatalf("SentCount = %d, want 1", f.smtp.SentCount())
	}
}
