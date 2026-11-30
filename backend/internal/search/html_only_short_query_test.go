package search

import (
	"context"
	"testing"

	"github.com/klauspost/compress/zstd"

	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

// TestReviewHTMLOnlyBodyShortQuery proves the 1-2 character body scan
// (appendShortBodies) finds a word that only appears in the HTML body of an
// HTML-only message, both for a body saved with an empty plain part and for a
// row stored before plain text was derived (plain column NULL). The preview
// and subject do not contain the word, so only the body scan can match.
func TestReviewHTMLOnlyBodyShortQuery(t *testing.T) {
	ctx := context.Background()
	f := newLocalSearchFixture(t)
	const html = "<html><body><p>请登录查看明细</p></body></html>"

	saved := f.insert(t, repository.MessageHeader{
		AccountID: f.gmailID, FolderID: f.inboxID, RemoteUID: 11,
		MessageID: "html-saved@example.com", Subject: "账单通知甲", Snippet: "详见正文",
	})
	if err := f.repo.SaveMessageBody(ctx, f.userID, saved.ID, "", html); err != nil {
		t.Fatalf("SaveMessageBody: %v", err)
	}

	legacy := f.insert(t, repository.MessageHeader{
		AccountID: f.gmailID, FolderID: f.inboxID, RemoteUID: 12,
		MessageID: "html-legacy@example.com", Subject: "账单通知乙", Snippet: "详见正文",
	})
	enc, err := zstd.NewWriter(nil)
	if err != nil {
		t.Fatalf("zstd.NewWriter: %v", err)
	}
	blob := enc.EncodeAll([]byte(html), nil)
	_ = enc.Close()
	if _, err := f.db.Exec(`INSERT INTO message_bodies (message_id, user_id, compression,
		body_plain_zstd, body_html_zstd, fetched_at) VALUES (?, ?, 'zstd', NULL, ?, 1)`,
		legacy.ID, f.userID, blob); err != nil {
		t.Fatalf("seed legacy body: %v", err)
	}
	if _, err := f.db.Exec(`UPDATE messages SET body_fetched = 1 WHERE id = ?`, legacy.ID); err != nil {
		t.Fatalf("mark legacy fetched: %v", err)
	}

	result, err := f.engine.SearchMessages(ctx, f.userID, SearchRequest{Query: "明细"})
	if err != nil {
		t.Fatalf("SearchMessages: %v", err)
	}
	if result.Engine != "scan" {
		t.Fatalf("engine = %q, want the range scan", result.Engine)
	}
	for _, want := range []string{"账单通知甲", "账单通知乙"} {
		if !contains(result.Messages, want) {
			t.Fatalf("short query returned %v, want %q", subjects(result.Messages), want)
		}
	}
}
