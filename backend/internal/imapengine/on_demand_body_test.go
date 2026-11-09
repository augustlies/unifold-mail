package imapengine

import (
	"context"
	"strings"
	"testing"

	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

// newBodyService wires the on-demand reader of the sync fixture to the same
// worker connection manager the sync uses, which is what production does.
func newBodyService(t *testing.T, f *syncFixture) *BodyService {
	t.Helper()
	return NewBodyService(f.repo, map[string]BodyFetcher{f.accountID: f.manager})
}

// TestOnDemandBodyFetchesUnfetchedMessage proves a message the first sync stored
// with body_fetched = 0 is fetched from the mailbox when it is opened, that the
// GBK text part is transcoded to UTF-8, and that the body is then compressed in
// message_bodies with body_fetched flipped to 1.
func TestOnDemandBodyFetchesUnfetchedMessage(t *testing.T) {
	ctx := context.Background()
	f := newSyncFixture(t)
	if err := f.worker.SyncAccount(ctx, f.userID, f.accountID); err != nil {
		t.Fatalf("SyncAccount: %v", err)
	}
	messageID := firstMessageID(t, f)
	before, err := f.repo.GetMessage(ctx, f.userID, messageID)
	if err != nil {
		t.Fatalf("GetMessage: %v", err)
	}
	if before.BodyFetched {
		t.Fatal("the initial sync must leave body_fetched = 0")
	}
	if _, _, found, err := f.repo.GetMessageBody(ctx, f.userID, messageID); err != nil || found {
		t.Fatalf("GetMessageBody before the fetch = found %v, err %v", found, err)
	}

	service := newBodyService(t, f)
	plain, html, err := service.EnsureMessageBody(ctx, f.userID, messageID)
	if err != nil {
		t.Fatalf("EnsureMessageBody: %v", err)
	}
	if !strings.Contains(plain, "增值税电子普通发票通知") {
		t.Fatalf("plain body = %q, want the GBK text transcoded to UTF-8", plain)
	}
	if strings.ContainsRune(plain, '\uFFFD') {
		t.Fatalf("plain body contains a replacement rune, i.e. mojibake: %q", plain)
	}
	if html != "" {
		t.Fatalf("a text/plain message must not report an HTML body, got %q", html)
	}

	after, err := f.repo.GetMessage(ctx, f.userID, messageID)
	if err != nil {
		t.Fatalf("GetMessage after the fetch: %v", err)
	}
	if !after.BodyFetched {
		t.Fatal("body_fetched must be 1 after the on-demand fetch")
	}
	stored, storedHTML, found, err := f.repo.GetMessageBody(ctx, f.userID, messageID)
	if err != nil || !found {
		t.Fatalf("GetMessageBody after the fetch = found %v, err %v", found, err)
	}
	if stored != plain || storedHTML != html {
		t.Fatalf("stored body = %q/%q, want the fetched %q/%q", stored, storedHTML, plain, html)
	}
	var compression string
	var blob []byte
	if err := f.sqlDB.QueryRowContext(ctx,
		`SELECT compression, body_plain_zstd FROM message_bodies
		 WHERE user_id = ? AND message_id = ?`, f.userID, messageID).
		Scan(&compression, &blob); err != nil {
		t.Fatalf("read message_bodies: %v", err)
	}
	if compression != "zstd" || !strings.HasPrefix(string(blob), "\x28\xb5\x2f\xfd") {
		t.Fatalf("body must be stored as a zstd frame, got %q %x", compression, blob)
	}
}

// TestOnDemandBodyServesStoredBody proves a message whose body is already
// compressed is served from message_bodies without touching the mailbox again.
func TestOnDemandBodyServesStoredBody(t *testing.T) {
	ctx := context.Background()
	f := newSyncFixture(t)
	if err := f.worker.SyncAccount(ctx, f.userID, f.accountID); err != nil {
		t.Fatalf("SyncAccount: %v", err)
	}
	messageID := firstMessageID(t, f)
	if err := f.repo.SaveMessageBody(ctx, f.userID, messageID, "已缓存的正文", "<p>已缓存的正文</p>"); err != nil {
		t.Fatalf("SaveMessageBody: %v", err)
	}
	fetchesBefore := f.server.FetchCount()

	service := newBodyService(t, f)
	plain, html, err := service.EnsureMessageBody(ctx, f.userID, messageID)
	if err != nil {
		t.Fatalf("EnsureMessageBody: %v", err)
	}
	if plain != "已缓存的正文" || html != "<p>已缓存的正文</p>" {
		t.Fatalf("body = %q/%q, want the stored body", plain, html)
	}
	if got := f.server.FetchCount(); got != fetchesBefore {
		t.Fatalf("a stored body must not be fetched again, FETCH count %d -> %d", fetchesBefore, got)
	}
}

// TestOnDemandThreadBodies proves a conversation is returned oldest first with
// every body fetched on demand and its attachment metadata attached.
func TestOnDemandThreadBodies(t *testing.T) {
	ctx := context.Background()
	f := newSyncFixture(t)
	if err := f.worker.SyncAccount(ctx, f.userID, f.accountID); err != nil {
		t.Fatalf("SyncAccount: %v", err)
	}
	stored, err := f.repo.GetMessage(ctx, f.userID, firstMessageID(t, f))
	if err != nil {
		t.Fatalf("GetMessage: %v", err)
	}
	if stored.ThreadID == "" {
		t.Fatal("the synced message must have a thread id")
	}

	service := newBodyService(t, f)
	details, err := service.EnsureThreadBodies(ctx, f.userID, stored.ThreadID)
	if err != nil {
		t.Fatalf("EnsureThreadBodies: %v", err)
	}
	if len(details) != 1 {
		t.Fatalf("got %d thread messages, want 1: %+v", len(details), details)
	}
	detail := details[0]
	if detail.Message.ID != stored.ID {
		t.Fatalf("thread message = %s, want %s", detail.Message.ID, stored.ID)
	}
	if !strings.Contains(detail.BodyPlain, "增值税电子普通发票通知") {
		t.Fatalf("thread body = %q, want the decoded Chinese text", detail.BodyPlain)
	}
	if len(detail.Attachments) != 1 || detail.Attachments[0].Filename != "2024年度劳务合同.pdf" {
		t.Fatalf("thread attachments = %+v, want the stored PDF", detail.Attachments)
	}
	if !detail.Message.BodyFetched {
		t.Fatal("the thread reader must leave body_fetched = 1")
	}
}

// TestOnDemandBodyRejectsBadInput proves the argument validation and the
// missing-connection path, so a reader never silently returns an empty body.
func TestOnDemandBodyRejectsBadInput(t *testing.T) {
	ctx := context.Background()
	f := newSyncFixture(t)
	if err := f.worker.SyncAccount(ctx, f.userID, f.accountID); err != nil {
		t.Fatalf("SyncAccount: %v", err)
	}
	messageID := firstMessageID(t, f)
	service := newBodyService(t, f)

	if _, _, err := service.EnsureMessageBody(ctx, "", messageID); err == nil {
		t.Fatal("an empty user id must be rejected")
	}
	if _, _, err := service.EnsureMessageBody(ctx, f.userID, ""); err == nil {
		t.Fatal("an empty message id must be rejected")
	}
	if _, _, err := service.EnsureMessageBody(ctx, f.userID, "missing-message"); err == nil {
		t.Fatal("an unknown message must be reported")
	}
	if _, err := service.EnsureThreadBodies(ctx, f.userID, ""); err == nil {
		t.Fatal("an empty thread id must be rejected")
	}
	if _, err := service.EnsureThreadBodies(ctx, f.userID, "missing-thread"); err != nil {
		t.Fatalf("an unknown thread must be empty, not an error: %v", err)
	}

	// A message of another tenant is invisible, so the reader cannot fetch it.
	other, err := f.repo.CreateUser(ctx, "bob", "argon2-hash", repository.RoleMember)
	if err != nil {
		t.Fatalf("CreateUser: %v", err)
	}
	if _, _, err := service.EnsureMessageBody(ctx, other.ID, messageID); err == nil {
		t.Fatal("another user's message must not be readable")
	}

	// Without a connection manager the body cannot be fetched, and the reader
	// must say so instead of returning an empty body.
	orphan := NewBodyService(f.repo, nil)
	if _, _, err := orphan.EnsureMessageBody(ctx, f.userID, messageID); err == nil {
		t.Fatal("a missing connection manager must be reported")
	}
	if _, err := NewBodyService(nil, nil).EnsureThreadBodies(ctx, f.userID, "thread"); err == nil {
		t.Fatal("an unconfigured service must be reported")
	}
}
