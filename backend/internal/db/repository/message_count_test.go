package repository

import (
	"context"
	"fmt"
	"testing"
)

func countAllByPaging(t *testing.T, repo *Repository, userID string, filter MessageFilter) int {
	t.Helper()
	total := 0
	cursor := ""
	for {
		f := filter
		f.Limit = 25
		f.Cursor = cursor
		page, err := repo.ListMessages(context.Background(), userID, f)
		if err != nil {
			t.Fatalf("ListMessages(%+v): %v", f, err)
		}
		total += len(page.Messages)
		if page.NextCursor == "" {
			return total
		}
		cursor = page.NextCursor
	}
}

func TestCountMessagesMatchesListMessages(t *testing.T) {
	ctx := context.Background()
	f := newSyncFixture(t, "alice-count")
	acc, err := f.repo.CreateAccount(ctx, f.userID, NewAccount{
		EmailAddress: "alice@gmail.com",
		IMAPHost: "imap.gmail.com", IMAPPort: 993, IMAPSecurity: "tls",
		SMTPHost: "smtp.gmail.com", SMTPPort: 465, SMTPSecurity: "tls",
		EncryptedCredential: "c", EncryptedDEK: "d",
	})
	if err != nil {
		t.Fatalf("CreateAccount: %v", err)
	}
	inboxID := seedFolder(t, f.repo, f.userID, acc.ID, "INBOX", "inbox", true)
	labelID := seedFolder(t, f.repo, f.userID, acc.ID, "Work", "custom", true)

	// Insert 120 unique messages: 100 in INBOX, 20 in Work, plus 10 duplicates of INBOX messages in Work.
	for i := 0; i < 100; i++ {
		msgID := fmt.Sprintf("<m-%03d@example.com>", i)
		id := seedMsg(t, f.repo, f.userID, acc.ID, inboxID, int64(i+1), msgID, false, int64(1000+i))
		if i < 40 {
			if _, err := f.repo.db.ExecContext(ctx, `UPDATE messages SET is_read = 0 WHERE id = ? AND user_id = ?`, id, f.userID); err != nil {
				t.Fatalf("mark unread: %v", err)
			}
		} else {
			if _, err := f.repo.db.ExecContext(ctx, `UPDATE messages SET is_read = 1 WHERE id = ? AND user_id = ?`, id, f.userID); err != nil {
				t.Fatalf("mark read: %v", err)
			}
		}
		if i < 15 {
			if err := f.repo.SetMessageAICategory(ctx, f.userID, id, "important"); err != nil {
				t.Fatalf("SetMessageAICategory: %v", err)
			}
		}
		if i < 10 {
			// Same Message-ID in Work label (Gmail duplicate).
			dupID := seedMsg(t, f.repo, f.userID, acc.ID, labelID, int64(500+i), msgID, false, int64(1000+i))
			if _, err := f.repo.db.ExecContext(ctx, `UPDATE messages SET is_read = 0 WHERE id = ? AND user_id = ?`, dupID, f.userID); err != nil {
				t.Fatalf("mark dup unread: %v", err)
			}
		}
	}
	for i := 100; i < 120; i++ {
		msgID := fmt.Sprintf("<m-%03d@example.com>", i)
		seedMsg(t, f.repo, f.userID, acc.ID, labelID, int64(i+1), msgID, false, int64(1000+i))
	}

	falseVal := false
	cases := []struct {
		name   string
		filter MessageFilter
		want   int
	}{
		{"unified_dedup", MessageFilter{AccountID: acc.ID}, 120},
		{"unified_raw", MessageFilter{AccountID: acc.ID, Dedup: &falseVal}, 130},
		{"inbox_only", MessageFilter{AccountID: acc.ID, FolderID: inboxID}, 100},
		{"label_only", MessageFilter{AccountID: acc.ID, FolderID: labelID}, 30},
		{"unread_dedup", MessageFilter{AccountID: acc.ID, UnreadOnly: true}, 60},
		{"category_important", MessageFilter{AccountID: acc.ID, Category: "important"}, 15},
		{"account_filter", MessageFilter{AccountID: acc.ID}, 120},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got, err := f.repo.CountMessages(ctx, f.userID, tc.filter)
			if err != nil {
				t.Fatalf("CountMessages: %v", err)
			}
			if got != tc.want {
				t.Fatalf("CountMessages = %d, want %d", got, tc.want)
			}
			paged := countAllByPaging(t, f.repo, f.userID, tc.filter)
			if got != paged {
				t.Fatalf("CountMessages (%d) != paged ListMessages (%d)", got, paged)
			}
		})
	}
}
