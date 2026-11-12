package repository

import (
	"context"
	"fmt"
	"testing"
)

// poisonMessage stores a value that scanMessageRow cannot read into an int64.
// A row poisoned this way only breaks a list call if the query hands it to Go,
// so it shows whether paging happens in SQL or in Go memory.
func poisonMessage(t *testing.T, f *queryFixture, messageID string) {
	t.Helper()
	if _, err := f.repo.db.ExecContext(context.Background(),
		`UPDATE messages SET size_bytes = 'not-a-number' WHERE user_id = ? AND id = ?`,
		f.userID, messageID); err != nil {
		t.Fatalf("poison message: %v", err)
	}
}

// insertInboxMessages stores n distinct inbox messages, oldest first, and
// returns them in that order.
func insertInboxMessages(t *testing.T, f *queryFixture, n int) []*MessageHeader {
	t.Helper()
	out := make([]*MessageHeader, 0, n)
	for i := 0; i < n; i++ {
		out = append(out, f.insert(t, MessageHeader{
			AccountID: f.gmailID, FolderID: f.inboxID, RemoteUID: int64(i + 1),
			MessageID: fmt.Sprintf("paging-%d@example.com", i), Subject: fmt.Sprintf("paging-%d", i),
			FromAddress: "sender@example.com", ReceivedAt: int64(1_700_000_000_000 + i*1000),
		}))
	}
	return out
}

// TestReviewListMessagesDedupLimitsInSQL proves the deduplicated list reads only
// one page from SQLite: an old row far beyond the first page must not reach Go.
func TestReviewListMessagesDedupLimitsInSQL(t *testing.T) {
	f := newQueryFixture(t)
	msgs := insertInboxMessages(t, f, 10)
	poisonMessage(t, f, msgs[0].ID)

	result, err := f.repo.ListMessages(context.Background(), f.userID,
		MessageFilter{AccountID: AccountFilterAll, FolderRole: "inbox", Limit: 3})
	if err != nil {
		t.Fatalf("ListMessages read rows outside the page: %v", err)
	}
	if len(result.Messages) != 3 || result.Messages[0].ID != msgs[9].ID || result.NextCursor == "" {
		t.Fatalf("unexpected first page: %d rows, next=%q", len(result.Messages), result.NextCursor)
	}
}

// TestReviewListMessagesRawCursorInSQL proves the raw (dedup=false) list applies
// the cursor in SQL: rows newer than the cursor must not be scanned again.
func TestReviewListMessagesRawCursorInSQL(t *testing.T) {
	f := newQueryFixture(t)
	msgs := insertInboxMessages(t, f, 10)
	poisonMessage(t, f, msgs[9].ID)
	off := false
	cursor := encodeMessageCursor(msgs[7].ReceivedAt, msgs[7].ID)

	result, err := f.repo.ListMessages(context.Background(), f.userID,
		MessageFilter{FolderID: f.inboxID, Dedup: &off, Cursor: cursor, Limit: 3})
	if err != nil {
		t.Fatalf("ListMessages read rows before the cursor: %v", err)
	}
	if len(result.Messages) != 3 || result.Messages[0].ID != msgs[6].ID || result.NextCursor == "" {
		t.Fatalf("unexpected page: %d rows, next=%q", len(result.Messages), result.NextCursor)
	}
}

// TestReviewListMessagesDedupPagesAcrossCopies proves SQL-side dedup keeps the
// inbox copy as representative, orders by it and pages without repeats.
func TestReviewListMessagesDedupPagesAcrossCopies(t *testing.T) {
	ctx := context.Background()
	f := newQueryFixture(t)
	msgs := insertInboxMessages(t, f, 5)
	// A newer label copy of msgs[1]: the inbox copy stays representative, so the
	// group still sorts at msgs[1]'s time and appears exactly once.
	f.insert(t, MessageHeader{
		AccountID: f.gmailID, FolderID: f.workID, RemoteUID: 100,
		MessageID: msgs[1].MessageID, Subject: msgs[1].Subject,
		FromAddress: "sender@example.com", ReceivedAt: 1_800_000_000_000,
	})

	var got []string
	cursor := ""
	for page := 0; page < 10; page++ {
		result, err := f.repo.ListMessages(ctx, f.userID,
			MessageFilter{AccountID: AccountFilterAll, Cursor: cursor, Limit: 2})
		if err != nil {
			t.Fatalf("ListMessages page %d: %v", page, err)
		}
		for _, msg := range result.Messages {
			got = append(got, msg.ID)
			if msg.ID == msgs[1].ID && len(msg.Locations) != 2 {
				t.Fatalf("locations of deduplicated message = %+v, want 2", msg.Locations)
			}
		}
		if result.NextCursor == "" {
			break
		}
		cursor = result.NextCursor
	}
	want := []string{msgs[4].ID, msgs[3].ID, msgs[2].ID, msgs[1].ID, msgs[0].ID}
	if fmt.Sprint(got) != fmt.Sprint(want) {
		t.Fatalf("paged ids = %v, want %v", got, want)
	}
}
