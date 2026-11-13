package repository

import (
	"context"
	"fmt"
	"testing"
)

func TestListMessagesThreadSameFolderAndUnreadAggregate(t *testing.T) {
	ctx := context.Background()
	f := newQueryFixture(t)
	junkID := f.addFolder(t, f.gmailID, "Junk", "junk")

	// Two distinct messages in the same thread inside junk: older is unread & starred, newer is read & unstarred.
	f.insert(t, MessageHeader{
		AccountID: f.gmailID, FolderID: junkID, RemoteUID: 1,
		MessageID: "<m1@example.com>", ThreadID: "thr-junk",
		ReceivedAt: 1000, IsRead: false, IsStarred: true,
	})
	newer := f.insert(t, MessageHeader{
		AccountID: f.gmailID, FolderID: junkID, RemoteUID: 2,
		MessageID: "<m2@example.com>", ThreadID: "thr-junk",
		ReceivedAt: 2000, IsRead: true, IsStarred: false,
	})

	dedupOff := false
	res, err := f.repo.ListMessages(ctx, f.userID, MessageFilter{
		AccountID: f.gmailID,
		FolderID:  junkID,
		Dedup:     &dedupOff,
		Threaded:  true,
	})
	if err != nil {
		t.Fatalf("ListMessages(threaded junk): %v", err)
	}
	if len(res.Messages) != 1 {
		t.Fatalf("want 1 row for thread in junk, got %d", len(res.Messages))
	}
	got := res.Messages[0]
	if got.ID != newer.ID {
		t.Fatalf("want newest message %s as representative, got %s", newer.ID, got.ID)
	}
	if got.ThreadCount != 2 {
		t.Fatalf("want thread_count=2, got %d", got.ThreadCount)
	}
	if got.IsRead {
		t.Fatalf("want aggregated is_read=false when one message is unread")
	}
	if !got.IsStarred {
		t.Fatalf("want aggregated is_starred=true when one message is starred")
	}

	// Mark all messages in thread read -> whole thread becomes read.
	if _, err := f.repo.db.ExecContext(ctx, `UPDATE messages SET is_read = 1 WHERE user_id = ? AND thread_id = 'thr-junk'`, f.userID); err != nil {
		t.Fatalf("mark all read: %v", err)
	}
	res2, err := f.repo.ListMessages(ctx, f.userID, MessageFilter{
		AccountID: f.gmailID,
		FolderID:  junkID,
		Dedup:     &dedupOff,
		Threaded:  true,
	})
	if err != nil {
		t.Fatalf("ListMessages(all read): %v", err)
	}
	if len(res2.Messages) != 1 || !res2.Messages[0].IsRead {
		t.Fatalf("want 1 read row, got %+v", res2.Messages)
	}

	// Threaded=false keeps both rows.
	raw, err := f.repo.ListMessages(ctx, f.userID, MessageFilter{
		AccountID: f.gmailID,
		FolderID:  junkID,
		Dedup:     &dedupOff,
		Threaded:  false,
	})
	if err != nil {
		t.Fatalf("ListMessages(unthreaded): %v", err)
	}
	if len(raw.Messages) != 2 {
		t.Fatalf("want 2 rows when Threaded=false, got %d", len(raw.Messages))
	}
}

func TestListMessagesThreadDedupAndDifferentThreads(t *testing.T) {
	ctx := context.Background()
	f := newQueryFixture(t)

	// Same message in INBOX and Work (Gmail label copy), plus another message in the same thread.
	f.insert(t, MessageHeader{
		AccountID: f.gmailID, FolderID: f.inboxID, RemoteUID: 1,
		MessageID: "<dup@example.com>", ThreadID: "thr-1",
		ReceivedAt: 1000, IsRead: true,
	})
	f.insert(t, MessageHeader{
		AccountID: f.gmailID, FolderID: f.workID, RemoteUID: 2,
		MessageID: "<dup@example.com>", ThreadID: "thr-1",
		ReceivedAt: 1000, IsRead: true,
	})
	m2 := f.insert(t, MessageHeader{
		AccountID: f.gmailID, FolderID: f.inboxID, RemoteUID: 3,
		MessageID: "<reply@example.com>", ThreadID: "thr-1",
		ReceivedAt: 2000, IsRead: false,
	})

	// Different thread must not be merged.
	other := f.insert(t, MessageHeader{
		AccountID: f.gmailID, FolderID: f.inboxID, RemoteUID: 4,
		MessageID: "<other@example.com>", ThreadID: "thr-2",
		ReceivedAt: 3000, IsRead: true,
	})

	// Another user's message must not be visible.
	otherUser := mustUser(t, f.repo, "bob")
	kek := make([]byte, 32)
	bobAcc, err := f.repo.CreateAccount(ctx, otherUser.ID, sampleAccount(t, kek, "bob@example.org"))
	if err != nil {
		t.Fatalf("CreateAccount(bob): %v", err)
	}
	bobFolders, err := f.repo.UpsertFolders(ctx, otherUser.ID, bobAcc.ID, []NewFolder{{RemoteName: "INBOX", Role: "inbox", SyncEnabled: true}})
	if err != nil {
		t.Fatalf("UpsertFolders(bob): %v", err)
	}
	_, err = f.repo.InsertMessage(ctx, otherUser.ID, MessageHeader{
		AccountID: bobAcc.ID, FolderID: bobFolders[0].ID, RemoteUID: 1,
		MessageID: "<bob@example.org>", ThreadID: "thr-1", ReceivedAt: 9999,
	})
	if err != nil {
		t.Fatalf("InsertMessage(bob): %v", err)
	}

	res, err := f.repo.ListMessages(ctx, f.userID, MessageFilter{Threaded: true})
	if err != nil {
		t.Fatalf("ListMessages(unified threaded): %v", err)
	}
	if len(res.Messages) != 2 {
		t.Fatalf("want 2 threads, got %d", len(res.Messages))
	}
	if res.Messages[0].ID != other.ID || res.Messages[1].ID != m2.ID {
		t.Fatalf("unexpected order/representatives: got %s, %s", res.Messages[0].ID, res.Messages[1].ID)
	}
	if res.Messages[1].IsRead {
		t.Fatalf("want thr-1 unread")
	}
}

func TestListMessagesThreadPagination(t *testing.T) {
	ctx := context.Background()
	f := newQueryFixture(t)

	for i := 0; i < 25; i++ {
		thr := fmt.Sprintf("thr-%02d", i)
		base := int64((i + 1) * 100)
		f.insert(t, MessageHeader{
			AccountID: f.gmailID, FolderID: f.inboxID, RemoteUID: int64(i*2 + 1),
			MessageID: fmt.Sprintf("<a%d@example.com>", i), ThreadID: thr,
			ReceivedAt: base, IsRead: true,
		})
		f.insert(t, MessageHeader{
			AccountID: f.gmailID, FolderID: f.inboxID, RemoteUID: int64(i*2 + 2),
			MessageID: fmt.Sprintf("<b%d@example.com>", i), ThreadID: thr,
			ReceivedAt: base + 10, IsRead: false,
		})
	}

	seen := map[string]bool{}
	cursor := ""
	pages := 0
	for {
		res, err := f.repo.ListMessages(ctx, f.userID, MessageFilter{
			Threaded: true,
			Limit:    10,
			Cursor:   cursor,
		})
		if err != nil {
			t.Fatalf("page %d: %v", pages, err)
		}
		pages++
		for _, m := range res.Messages {
			if seen[m.ThreadID] {
				t.Fatalf("duplicate thread %s on page %d", m.ThreadID, pages)
			}
			seen[m.ThreadID] = true
		}
		if res.NextCursor == "" {
			break
		}
		cursor = res.NextCursor
	}
	if pages != 3 {
		t.Fatalf("want 3 pages, got %d", pages)
	}
	if len(seen) != 25 {
		t.Fatalf("want 25 unique threads, got %d", len(seen))
	}
}
