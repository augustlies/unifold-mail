package handlers_test

import (
	"context"
	"encoding/json"
	"net/http"
	"testing"

	"github.com/unifold-project/unifold/backend/internal/crypto"
	"github.com/unifold-project/unifold/backend/pkg/fakemail"
)

const reviewAttackerHost = "mail.attacker.example"

// TestReviewAccountHostChangeRequiresCredential reproduces REVIEW-P3-06: a
// PATCH that only moves imap.host or smtp.host to another server must be
// refused unless a fresh credential comes with it, so the stored secret is
// never sent to a server the owner did not authorise it for.
func TestReviewAccountHostChangeRequiresCredential(t *testing.T) {
	h := newHarness(t, fakemail.Config{Username: mailboxEmail, Password: mailboxSecret})
	ctx := context.Background()

	account := dataOf(t, h.do(http.MethodPost, "/api/v1/accounts",
		h.serverPayload(true, mailboxEmail)), http.StatusCreated)["account"].(map[string]any)
	accountID, _ := account["id"].(string)
	userID, _ := account["user_id"].(string)
	if accountID == "" || userID == "" {
		t.Fatal("created account has no id or user_id")
	}
	before, err := h.repo.GetAccount(ctx, userID, accountID)
	if err != nil {
		t.Fatalf("GetAccount: %v", err)
	}

	for _, field := range []string{"imap", "smtp"} {
		rec := h.do(http.MethodPatch, "/api/v1/accounts/"+accountID, map[string]any{
			field: map[string]any{"host": reviewAttackerHost, "port": 993, "security": "tls"},
		})
		if rec.Code != http.StatusBadRequest {
			t.Fatalf("%s host change without credential: status = %d, want 400", field, rec.Code)
		}
		var body struct {
			Error struct {
				Code string `json:"code"`
			} `json:"error"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
			t.Fatalf("%s host change: decode error body: %v", field, err)
		}
		if code := body.Error.Code; code != "CREDENTIAL_REQUIRED" {
			t.Fatalf("%s host change without credential: code = %q", field, code)
		}
	}
	stored, err := h.repo.GetAccount(ctx, userID, accountID)
	if err != nil {
		t.Fatalf("GetAccount: %v", err)
	}
	if stored.IMAPHost != before.IMAPHost || stored.SMTPHost != before.SMTPHost ||
		stored.IMAPPort != before.IMAPPort || stored.SMTPPort != before.SMTPPort {
		t.Fatal("refused patch still changed the stored servers")
	}

	// Re-sending the current host is not a move.
	rec := h.do(http.MethodPatch, "/api/v1/accounts/"+accountID, map[string]any{
		"imap": map[string]any{"host": before.IMAPHost, "port": before.IMAPPort, "security": "none"},
	})
	if rec.Code != http.StatusOK {
		t.Fatalf("same-host patch: status = %d", rec.Code)
	}

	// A host change together with a fresh credential is allowed.
	rec = h.do(http.MethodPatch, "/api/v1/accounts/"+accountID, map[string]any{
		"imap":       map[string]any{"host": reviewAttackerHost, "port": 993, "security": "tls"},
		"credential": "rotated-app-password",
	})
	if rec.Code != http.StatusOK {
		t.Fatalf("host change with credential: status = %d", rec.Code)
	}
	stored, err = h.repo.GetAccount(ctx, userID, accountID)
	if err != nil {
		t.Fatalf("GetAccount: %v", err)
	}
	if stored.IMAPHost != reviewAttackerHost {
		t.Fatalf("imap host = %q, want %q", stored.IMAPHost, reviewAttackerHost)
	}
	plain, err := crypto.OpenCredential(h.kek, stored.EncryptedCredential, stored.EncryptedDEK)
	if err != nil || string(plain) != "rotated-app-password" {
		t.Fatal("stored credential is not the freshly supplied one")
	}

	// Cosmetic patches keep working without a credential.
	rec = h.do(http.MethodPatch, "/api/v1/accounts/"+accountID,
		map[string]any{"display_name": "工作邮箱"})
	if rec.Code != http.StatusOK {
		t.Fatalf("display name patch: status = %d", rec.Code)
	}
}
