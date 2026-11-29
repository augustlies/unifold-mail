package imapengine

import (
	"bytes"
	"context"
	"errors"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/emersion/go-imap/v2"
	"github.com/emersion/go-imap/v2/imapclient"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
	"github.com/unifold-project/unifold/backend/pkg/fakemail"
)

type failFolderRebuildRepository struct {
	SyncRepository
	FolderMessageRebuildRepository
	writes int
	failAt int
}

type changeUIDValidityDuringRebuildRepository struct {
	SyncRepository
	FolderMessageRebuildRepository
	change func()
}

type gatedActionWorker struct {
	inner ActionWorker
	start chan struct{}
	allow chan struct{}
}

func (w *gatedActionWorker) WithWorker(ctx context.Context, fn func(client *imapclient.Client) error) error {
	close(w.start)
	select {
	case <-w.allow:
		return w.inner.WithWorker(ctx, fn)
	case <-ctx.Done():
		return ctx.Err()
	}
}

func (r *changeUIDValidityDuringRebuildRepository) UpdateFolderMessageRebuildState(ctx context.Context,
	userID, rebuildID string, uidValidity, uidNext, highestModSeq int64) error {
	if err := r.FolderMessageRebuildRepository.UpdateFolderMessageRebuildState(
		ctx, userID, rebuildID, uidValidity, uidNext, highestModSeq); err != nil {
		return err
	}
	r.change()
	r.change = nil
	return nil
}

func (r *failFolderRebuildRepository) InsertFolderMessageRebuildMessage(ctx context.Context, userID, rebuildID string,
	message repository.MessageHeader, attachments []repository.AttachmentRecord) (*repository.MessageHeader, error) {
	r.writes++
	if r.writes == r.failAt {
		return nil, errors.New("injected stage write failure")
	}
	return r.FolderMessageRebuildRepository.InsertFolderMessageRebuildMessage(ctx,
		userID, rebuildID, message, attachments)
}

func TestUIDValidityRebuildFailurePreservesPreviousSnapshot(t *testing.T) {
	ctx := context.Background()
	f := newCondstoreFixture(t, fakemail.Config{})
	f.server.AddMailbox("INBOX", nil, 10)
	f.server.AddMessage("INBOX", fakemail.Message{
		Subject: "old generation one", From: "a@example.com", To: "alice@example.com",
		Raw: []byte("Subject: oldgenerationtoken\r\n\r\n"),
	})
	f.server.AddMessage("INBOX", fakemail.Message{
		Subject: "old generation two", From: "b@example.com", To: "alice@example.com",
		Raw: []byte("Subject: old generation two\r\n\r\n"),
	})
	if err := f.worker.SyncAccount(ctx, f.userID, f.account.ID); err != nil {
		t.Fatalf("initial SyncAccount: %v", err)
	}
	inbox := inboxFolder(t, f)
	oldMessage := messageByUID(t, f, inbox.ID, 1)
	if err := f.repo.SaveMessageBody(ctx, f.userID, oldMessage.ID, "oldgenerationtoken", ""); err != nil {
		t.Fatalf("SaveMessageBody: %v", err)
	}
	if err := f.repo.ReplaceMessageAttachments(ctx, f.userID, oldMessage.ID,
		[]repository.AttachmentRecord{{PartID: "2", Filename: "old.pdf"}}); err != nil {
		t.Fatalf("ReplaceMessageAttachments: %v", err)
	}

	f.server.SetMailboxUIDValidity("INBOX", 25, true)
	f.server.AddMessage("INBOX", fakemail.Message{
		Subject: "new generation one", From: "c@example.com", To: "alice@example.com",
		Raw: []byte("Subject: new generation one\r\n\r\n"),
	})
	f.server.AddMessage("INBOX", fakemail.Message{
		Subject: "new generation two", From: "d@example.com", To: "alice@example.com",
		Raw: []byte("Subject: new generation two\r\n\r\n"),
	})
	failing := &failFolderRebuildRepository{
		SyncRepository: f.repo, FolderMessageRebuildRepository: f.repo, failAt: 2,
	}
	f.worker.repo = failing
	if err := f.worker.SyncFolderIncremental(ctx, f.userID, f.account, &inbox); err == nil {
		t.Fatal("partial staged rebuild unexpectedly succeeded")
	}

	if got := countFolderMessages(t, f, inbox.ID); got != 2 {
		t.Fatalf("live message count after failed rebuild = %d, want 2", got)
	}
	if current := inboxFolder(t, f); current.UIDValidity != 10 || current.UIDNext != 3 {
		t.Fatalf("live cursor after failed rebuild = %d/%d, want 10/3", current.UIDValidity, current.UIDNext)
	}
	if _, err := f.repo.GetMessage(ctx, f.userID, oldMessage.ID); err != nil {
		t.Fatalf("old message disappeared after failed rebuild: %v", err)
	}
	if plain, _, found, err := f.repo.GetMessageBody(ctx, f.userID, oldMessage.ID); err != nil || !found || plain != "oldgenerationtoken" {
		t.Fatalf("old body after failed rebuild = %q, found %v, err %v", plain, found, err)
	}
	attachments, err := f.repo.ListAttachmentsByMessage(ctx, f.userID, oldMessage.ID)
	if err != nil || len(attachments) != 1 || attachments[0].Filename != "old.pdf" {
		t.Fatalf("old attachments after failed rebuild = %+v, %v", attachments, err)
	}
	var oldHits, newHits, rebuilds int
	if err := f.sqlDB.QueryRow(`SELECT COUNT(*) FROM messages_fts WHERE messages_fts MATCH ?`, "oldgenerationtoken").Scan(&oldHits); err != nil {
		t.Fatalf("query old FTS row: %v", err)
	}
	if err := f.sqlDB.QueryRow(`SELECT COUNT(*) FROM messages_fts WHERE messages_fts MATCH ?`, "newgeneration").Scan(&newHits); err != nil {
		t.Fatalf("query staged FTS row: %v", err)
	}
	if err := f.sqlDB.QueryRow(`SELECT COUNT(*) FROM folder_message_rebuilds WHERE user_id = ?`, f.userID).Scan(&rebuilds); err != nil {
		t.Fatalf("count rebuild runs: %v", err)
	}
	if oldHits == 0 || newHits != 0 || rebuilds != 0 {
		t.Fatalf("after failed rebuild: old FTS=%d new FTS=%d stage runs=%d", oldHits, newHits, rebuilds)
	}
}

func TestUIDValidityRebuildDoesNotThreadNewMessagesToOldGeneration(t *testing.T) {
	ctx := context.Background()
	f := newCondstoreFixture(t, fakemail.Config{})
	f.server.AddMailbox("INBOX", nil, 10)
	f.server.AddMessage("INBOX", fakemail.Message{
		Subject: "old topic", From: "a@example.com", To: "alice@example.com",
		Raw: []byte("Message-ID: <old@example.com>\r\nSubject: old topic\r\n\r\n"),
	})
	if err := f.worker.SyncAccount(ctx, f.userID, f.account.ID); err != nil {
		t.Fatalf("initial SyncAccount: %v", err)
	}
	inbox := inboxFolder(t, f)
	oldMessage := messageByUID(t, f, inbox.ID, 1)
	oldThread := oldMessage.ThreadID

	f.server.SetMailboxUIDValidity("INBOX", 25, true)
	f.server.AddMessage("INBOX", fakemail.Message{
		Subject: "new topic", From: "b@example.com", To: "alice@example.com",
		Raw: []byte("Message-ID: <new@example.com>\r\nIn-Reply-To: <old@example.com>\r\nSubject: new topic\r\n\r\n"),
	})
	f.server.AddMessage("INBOX", fakemail.Message{
		Subject: "Re: new topic", From: "a@example.com", To: "alice@example.com",
		Raw: []byte("Message-ID: <reply@example.com>\r\nIn-Reply-To: <new@example.com>\r\nSubject: Re: new topic\r\n\r\n"),
	})
	if err := f.worker.SyncAccount(ctx, f.userID, f.account.ID); err != nil {
		t.Fatalf("SyncAccount after UIDVALIDITY change: %v", err)
	}
	rebuilt := messageByUID(t, f, inbox.ID, 1)
	if rebuilt.ThreadID == oldThread {
		t.Fatalf("new generation inherited old thread %q from replaced mailbox data", oldThread)
	}
	reply := messageByUID(t, f, inbox.ID, 2)
	if reply.ThreadID != rebuilt.ThreadID {
		t.Fatalf("new staged reply thread = %q, first staged message thread = %q", reply.ThreadID, rebuilt.ThreadID)
	}
}

func TestUIDValidityRebuildAbortsWhenRemoteGenerationChangesAgain(t *testing.T) {
	ctx := context.Background()
	f := newCondstoreFixture(t, fakemail.Config{})
	f.server.AddMailbox("INBOX", nil, 10)
	f.server.AddMessage("INBOX", fakemail.Message{
		Subject: "old snapshot", From: "a@example.com", To: "alice@example.com",
		Raw: []byte("Message-ID: <old-generation@example.com>\r\nSubject: old snapshot\r\n\r\n"),
	})
	if err := f.worker.SyncAccount(ctx, f.userID, f.account.ID); err != nil {
		t.Fatalf("initial SyncAccount: %v", err)
	}
	inbox := inboxFolder(t, f)
	oldID := messageByUID(t, f, inbox.ID, 1).ID
	f.server.SetMailboxUIDValidity("INBOX", 25, true)
	f.server.AddMessage("INBOX", fakemail.Message{
		Subject: "staged snapshot", From: "b@example.com", To: "alice@example.com",
		Raw: []byte("Message-ID: <staged-generation@example.com>\r\nSubject: staged snapshot\r\n\r\n"),
	})
	f.worker.repo = &changeUIDValidityDuringRebuildRepository{
		SyncRepository: f.repo, FolderMessageRebuildRepository: f.repo,
		change: func() { f.server.SetMailboxUIDValidity("INBOX", 30, false) },
	}
	if err := f.worker.SyncFolderIncremental(ctx, f.userID, f.account, &inbox); err == nil {
		t.Fatal("rebuild unexpectedly committed after remote UIDVALIDITY changed again")
	}
	if _, err := f.repo.GetMessage(ctx, f.userID, oldID); err != nil {
		t.Fatalf("old live message disappeared: %v", err)
	}
	if current := inboxFolder(t, f); current.UIDValidity != 10 || countFolderMessages(t, f, inbox.ID) != 1 {
		t.Fatalf("live snapshot after second UIDVALIDITY change = %+v count=%d", current, countFolderMessages(t, f, inbox.ID))
	}
	var stages int
	if err := f.sqlDB.QueryRowContext(ctx,
		`SELECT COUNT(*) FROM folder_message_rebuilds WHERE user_id = ? AND folder_id = ?`,
		f.userID, inbox.ID).Scan(&stages); err != nil || stages != 0 {
		t.Fatalf("staging runs after aborted rebuild = %d, err %v", stages, err)
	}
}

func TestFailedUIDValidityRebuildRejectsColdReadsAndOldAction(t *testing.T) {
	ctx := context.Background()
	f := newCondstoreFixture(t, fakemail.Config{})
	f.server.AddMailbox("INBOX", nil, 10)
	f.server.AddMessage("INBOX", fakemail.Message{
		Subject: "old title", From: "a@example.com", To: "alice@example.com",
		Raw: []byte("Message-ID: <old-cold@example.com>\r\nSubject: old title\r\nContent-Type: text/plain; charset=UTF-8\r\n\r\nold-body-token"),
	})
	if err := f.worker.SyncAccount(ctx, f.userID, f.account.ID); err != nil {
		t.Fatalf("initial SyncAccount: %v", err)
	}
	inbox := inboxFolder(t, f)
	oldMessage, err := f.repo.GetMessageByFolderUID(ctx, f.userID, inbox.ID, 1)
	if err != nil || oldMessage.FolderUIDValidity != 10 {
		t.Fatalf("old message generation = %d, err %v; want 10", oldMessage.FolderUIDValidity, err)
	}
	if err := f.repo.ReplaceMessageAttachments(ctx, f.userID, oldMessage.ID,
		[]repository.AttachmentRecord{{PartID: "2", Filename: "old.pdf", ContentType: "application/pdf"}}); err != nil {
		t.Fatalf("seed old attachment: %v", err)
	}
	oldAttachment, err := f.repo.ListAttachmentsByMessage(ctx, f.userID, oldMessage.ID)
	if err != nil || len(oldAttachment) != 1 {
		t.Fatalf("old attachment metadata = %+v, err %v", oldAttachment, err)
	}
	if err := f.repo.ApplyBatchAction(ctx, f.userID, []string{oldMessage.ID}, repository.ActionStar, ""); err != nil {
		t.Fatalf("queue old UID action: %v", err)
	}

	f.server.SetMailboxUIDValidity("INBOX", 25, true)
	f.server.AddMessage("INBOX", fakemail.Message{
		Subject: "new title", From: "b@example.com", To: "alice@example.com",
		Raw: []byte("Message-ID: <new-cold@example.com>\r\nSubject: new title\r\nContent-Type: text/plain; charset=UTF-8\r\n\r\nnew-body-secret"),
		Attachments: []fakemail.AttachmentPart{{PartID: "2", Filename: "new.pdf",
			ContentType: "application/pdf", Data: []byte("new-attachment-secret")}},
	})
	f.worker.repo = &failFolderRebuildRepository{
		SyncRepository: f.repo, FolderMessageRebuildRepository: f.repo, failAt: 1,
	}
	if err := f.worker.SyncFolderIncremental(ctx, f.userID, f.account, &inbox); err == nil {
		t.Fatal("injected UIDVALIDITY rebuild failure did not occur")
	}

	fetchesBefore := f.server.FetchCount()
	bodyService := NewBodyService(f.repo, map[string]BodyFetcher{f.account.ID: f.manager})
	if _, _, err := bodyService.EnsureMessageBody(ctx, f.userID, oldMessage.ID); !errors.Is(err, ErrUIDValidityChanged) {
		t.Fatalf("cold body read error = %v, want ErrUIDValidityChanged", err)
	}
	if got := f.server.FetchCount(); got != fetchesBefore {
		t.Fatalf("body read fetched remote content after generation mismatch, FETCH %d -> %d", fetchesBefore, got)
	}
	if current, err := f.repo.GetMessage(ctx, f.userID, oldMessage.ID); err != nil || current.BodyFetched {
		t.Fatalf("old message body state = %+v, %v; must remain cold", current, err)
	}

	var attachmentOut bytes.Buffer
	streamer := NewAttachmentStreamer(f.repo, map[string]AttachmentFetcher{f.account.ID: f.manager}, nil)
	if _, err := streamer.StreamAttachment(ctx, f.userID, oldAttachment[0].ID, &attachmentOut); !errors.Is(err, ErrUIDValidityChanged) {
		t.Fatalf("cold attachment error = %v, want ErrUIDValidityChanged", err)
	}
	if attachmentOut.Len() != 0 {
		t.Fatalf("stale attachment leaked %q", attachmentOut.String())
	}

	// A prior local cache remains safe to read after a failed rebuild.
	cache := NewAttachmentCache(t.TempDir(), 1<<20, f.repo)
	temp, tempPath, err := cache.TempFile(oldAttachment[0].ID)
	if err != nil {
		t.Fatalf("TempFile: %v", err)
	}
	if _, err := temp.Write([]byte("old-cached-attachment")); err != nil {
		t.Fatalf("write attachment cache: %v", err)
	}
	if err := temp.Close(); err != nil {
		t.Fatalf("close attachment cache: %v", err)
	}
	if _, err := cache.Commit(ctx, f.userID, oldAttachment[0].ID, int64(len("old-cached-attachment")), tempPath); err != nil {
		t.Fatalf("Commit cache: %v", err)
	}
	streamer = NewAttachmentStreamer(f.repo, map[string]AttachmentFetcher{f.account.ID: f.manager}, cache)
	var cached bytes.Buffer
	if _, err := streamer.StreamAttachment(ctx, f.userID, oldAttachment[0].ID, &cached); err != nil {
		t.Fatalf("cached old attachment should remain readable: %v", err)
	}
	if cached.String() != "old-cached-attachment" {
		t.Fatalf("cached old bytes = %q", cached.String())
	}

	// A queued local action still addresses the old UID. It must not flag the
	// new message that reused UID 1, even if the action executor is invoked.
	if _, err := NewActionExecutor(f.repo, f.manager, f.account).RunPendingActions(ctx, f.userID, f.account.ID); err != nil {
		t.Fatalf("RunPendingActions: %v", err)
	}
	remote := f.server.Mailbox("INBOX")
	starred := false
	if len(remote.Messages) == 1 {
		for _, flag := range remote.Messages[0].Flags {
			starred = starred || strings.EqualFold(flag, string(imap.FlagFlagged))
		}
	}
	if len(remote.Messages) != 1 || starred {
		t.Fatalf("old STAR action reached new UID generation: %+v", remote.Messages)
	}
	actions, err := f.repo.ListSyncActions(ctx, f.userID, f.account.ID, 10)
	if err != nil || len(actions) != 1 || actions[0].Status != repository.SyncActionFailed {
		t.Fatalf("stale action state = %+v, err %v", actions, err)
	}
	if strings.TrimSpace(remote.Messages[0].Subject) != "new title" {
		t.Fatalf("fake server new generation = %+v", remote.Messages[0])
	}
}

func TestBackfillRejectsUIDFromPreviousMailboxGeneration(t *testing.T) {
	ctx := context.Background()
	f := newCondstoreFixture(t, fakemail.Config{})
	f.server.AddMailbox("INBOX", nil, 10)
	f.server.AddMessage("INBOX", fakemail.Message{
		Subject: "old", From: "a@example.com", To: "alice@example.com",
		Raw: []byte("Message-ID: <backfill-old@example.com>\r\nSubject: old\r\nContent-Type: text/plain\r\n\r\nold-body"),
	})
	if err := f.worker.SyncAccount(ctx, f.userID, f.account.ID); err != nil {
		t.Fatalf("initial SyncAccount: %v", err)
	}
	inbox := inboxFolder(t, f)
	f.server.SetMailboxUIDValidity("INBOX", 25, true)
	f.server.AddMessage("INBOX", fakemail.Message{
		Subject: "new", From: "b@example.com", To: "alice@example.com",
		Raw: []byte("Message-ID: <backfill-new@example.com>\r\nSubject: new\r\nContent-Type: text/plain\r\n\r\nnew-generation-secret"),
	})
	f.worker.repo = &failFolderRebuildRepository{
		SyncRepository: f.repo, FolderMessageRebuildRepository: f.repo, failAt: 1,
	}
	if err := f.worker.SyncFolderIncremental(ctx, f.userID, f.account, &inbox); err == nil {
		t.Fatal("injected rebuild failure did not occur")
	}
	beforeFetches := f.server.FetchCount()
	backfiller := &BodyBackfiller{
		Repo: f.repo,
		FetcherFor: func(context.Context, string, string) (BodyFetcher, error) {
			return f.manager, nil
		},
		MaxCacheMB: 10,
	}
	attempted, _, err := backfiller.BackfillAccountOnce(ctx, f.userID, f.account.ID)
	if err != nil || attempted != 1 {
		t.Fatalf("BackfillAccountOnce = %d attempts, %v", attempted, err)
	}
	if got := f.server.FetchCount(); got != beforeFetches {
		t.Fatalf("backfiller fetched the reused UID after mismatch: FETCH %d -> %d", beforeFetches, got)
	}
	old := messageByUID(t, f, inbox.ID, 1)
	if old.BodyFetched {
		t.Fatal("old message was marked body_fetched from the new UID generation")
	}
}

func TestFailedRebuildStillServesPreviouslyCachedBody(t *testing.T) {
	ctx := context.Background()
	f := newCondstoreFixture(t, fakemail.Config{})
	f.server.AddMailbox("INBOX", nil, 10)
	f.server.AddMessage("INBOX", fakemail.Message{
		Subject: "old", From: "a@example.com", To: "alice@example.com",
		Raw: []byte("Message-ID: <cached-old@example.com>\r\nSubject: old\r\n\r\n"),
	})
	if err := f.worker.SyncAccount(ctx, f.userID, f.account.ID); err != nil {
		t.Fatalf("initial SyncAccount: %v", err)
	}
	inbox := inboxFolder(t, f)
	old := messageByUID(t, f, inbox.ID, 1)
	if err := f.repo.SaveMessageBody(ctx, f.userID, old.ID, "previously-cached-body", ""); err != nil {
		t.Fatalf("SaveMessageBody: %v", err)
	}
	f.server.SetMailboxUIDValidity("INBOX", 25, true)
	f.server.AddMessage("INBOX", fakemail.Message{
		Subject: "new", From: "b@example.com", To: "alice@example.com",
		Raw: []byte("Message-ID: <cached-new@example.com>\r\nSubject: new\r\n\r\nnew-generation-secret"),
	})
	f.worker.repo = &failFolderRebuildRepository{
		SyncRepository: f.repo, FolderMessageRebuildRepository: f.repo, failAt: 1,
	}
	if err := f.worker.SyncFolderIncremental(ctx, f.userID, f.account, &inbox); err == nil {
		t.Fatal("injected rebuild failure did not occur")
	}
	fetches := f.server.FetchCount()
	plain, _, err := NewBodyService(f.repo, map[string]BodyFetcher{f.account.ID: f.manager}).
		EnsureMessageBody(ctx, f.userID, old.ID)
	if err != nil || plain != "previously-cached-body" {
		t.Fatalf("cached body after failed rebuild = %q, %v", plain, err)
	}
	if got := f.server.FetchCount(); got != fetches {
		t.Fatalf("cached read contacted IMAP: FETCH %d -> %d", fetches, got)
	}
}

type gatedWorker struct {
	inner BodyFetcher
	start chan struct{}
	allow chan struct{}
	once  sync.Once
}

func (g *gatedWorker) WithWorker(ctx context.Context, fn func(client *imapclient.Client) error) error {
	g.once.Do(func() { close(g.start) })
	select {
	case <-g.allow:
		return g.inner.WithWorker(ctx, fn)
	case <-ctx.Done():
		return ctx.Err()
	}
}

func newGatedUIDReuseFixture(t *testing.T) (*condstoreFixture, repository.Folder,
	repository.MessageHeader, repository.AttachmentRecord) {
	t.Helper()
	f := newCondstoreFixture(t, fakemail.Config{})
	f.server.AddMailbox("INBOX", nil, 10)
	f.server.AddMessage("INBOX", fakemail.Message{
		Subject: "old title", From: "a@example.com", To: "alice@example.com",
		Raw: []byte("Message-ID: <old-generation@example.com>\r\nSubject: old title\r\nContent-Type: text/plain; charset=UTF-8\r\n\r\nold-generation-body"),
		Attachments: []fakemail.AttachmentPart{{PartID: "2", Filename: "old.pdf",
			ContentType: "application/pdf", Data: []byte("old-generation-attachment")}},
	})
	if err := f.worker.SyncAccount(context.Background(), f.userID, f.account.ID); err != nil {
		t.Fatalf("initial SyncAccount: %v", err)
	}
	folder := inboxFolder(t, f)
	message := messageByUID(t, f, folder.ID, 1)
	attachments, err := f.repo.ListAttachmentsByMessage(context.Background(), f.userID, message.ID)
	if err != nil || len(attachments) != 1 {
		t.Fatalf("old attachments = %+v, err %v", attachments, err)
	}
	return f, folder, message, attachments[0]
}

func finishUIDReuseRebuild(t *testing.T, f *condstoreFixture, folder repository.Folder) {
	t.Helper()
	f.server.SetMailboxUIDValidity("INBOX", 25, true)
	f.server.AddMessage("INBOX", fakemail.Message{
		Subject: "new title", From: "b@example.com", To: "alice@example.com",
		Raw: []byte("Message-ID: <new-generation@example.com>\r\nSubject: new title\r\nContent-Type: text/plain; charset=UTF-8\r\n\r\nnew-generation-secret"),
		Attachments: []fakemail.AttachmentPart{{PartID: "2", Filename: "new.pdf",
			ContentType: "application/pdf", Data: []byte("new-generation-secret")}},
	})
	if err := f.worker.SyncFolderIncremental(context.Background(), f.userID, f.account, &folder); err != nil {
		t.Fatalf("successful UIDVALIDITY rebuild: %v", err)
	}
}

func TestQueuedActionCannotCrossSuccessfulUIDValiditySwap(t *testing.T) {
	ctx := context.Background()
	f, folder, oldMessage, _ := newGatedUIDReuseFixture(t)
	if err := f.repo.ApplyBatchAction(ctx, f.userID, []string{oldMessage.ID}, repository.ActionStar, ""); err != nil {
		t.Fatalf("queue old STAR action: %v", err)
	}
	worker := &gatedActionWorker{inner: f.manager, start: make(chan struct{}), allow: make(chan struct{})}
	executor := NewActionExecutor(f.repo, worker, f.account)
	type actionResult struct {
		done int
		err  error
	}
	result := make(chan actionResult, 1)
	go func() {
		done, err := executor.RunPendingActions(ctx, f.userID, f.account.ID)
		result <- actionResult{done: done, err: err}
	}()
	var releaseOnce sync.Once
	releaseWorker := func() { releaseOnce.Do(func() { close(worker.allow) }) }
	defer releaseWorker()
	select {
	case <-worker.start:
	case run := <-result:
		t.Fatalf("RunPendingActions returned before waiting for Worker: done=%d err=%v", run.done, run.err)
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for the action to reach Worker")
	}
	claimed, err := f.repo.ListSyncActions(ctx, f.userID, f.account.ID, 10)
	if err != nil || len(claimed) != 1 || claimed[0].Status != repository.SyncActionProcessing {
		t.Fatalf("queued action while awaiting Worker = %+v, err %v; want processing", claimed, err)
	}

	finishUIDReuseRebuild(t, f, folder)
	releaseWorker()
	got := <-result
	if got.err != nil || got.done != 0 {
		t.Fatalf("stale action execution = done %d, err %v; want no action delivered", got.done, got.err)
	}
	remote := f.server.Mailbox("INBOX")
	if len(remote.Messages) != 1 {
		t.Fatalf("new UID generation contains %d messages, want 1", len(remote.Messages))
	}
	for _, flag := range remote.Messages[0].Flags {
		if strings.EqualFold(flag, string(imap.FlagFlagged)) {
			t.Fatalf("old STAR action changed the new UID generation: %+v", remote.Messages[0])
		}
	}
	actions, err := f.repo.ListSyncActions(ctx, f.userID, f.account.ID, 10)
	if err != nil || len(actions) != 1 || actions[0].Status != repository.SyncActionDead {
		t.Fatalf("retired action after stale executor resumed = %+v, err %v; want dead", actions, err)
	}
	if peak := f.server.MaxIMAPConns(); peak > MaxConnectionsPerAccount {
		t.Fatalf("fake IMAP observed %d concurrent connections, limit is %d", peak, MaxConnectionsPerAccount)
	}
}

func TestQueuedBodyReadCannotCrossSuccessfulUIDValiditySwap(t *testing.T) {
	f, folder, oldMessage, _ := newGatedUIDReuseFixture(t)
	gated := &gatedWorker{inner: f.manager, start: make(chan struct{}), allow: make(chan struct{})}
	service := NewBodyService(f.repo, map[string]BodyFetcher{f.account.ID: gated})
	type bodyResult struct {
		plain string
		err   error
	}
	result := make(chan bodyResult, 1)
	go func() {
		plain, _, err := service.EnsureMessageBody(context.Background(), f.userID, oldMessage.ID)
		result <- bodyResult{plain: plain, err: err}
	}()
	<-gated.start // message and old UIDVALIDITY have been captured before Worker acquisition
	finishUIDReuseRebuild(t, f, folder)
	close(gated.allow)
	read := <-result
	if !errors.Is(read.err, ErrUIDValidityChanged) || read.plain != "" {
		t.Fatalf("queued stale body request = %q, %v; want a generation error and no body", read.plain, read.err)
	}
	current, err := f.repo.GetMessageByFolderUID(context.Background(), f.userID, folder.ID, 1)
	if err != nil || current.Subject != "new title" || current.BodyFetched {
		t.Fatalf("new generation message after stale request = %+v, err %v", current, err)
	}
}

func TestQueuedAttachmentReadCannotCrossSuccessfulUIDValiditySwap(t *testing.T) {
	f, folder, _, oldAttachment := newGatedUIDReuseFixture(t)
	gated := &gatedWorker{inner: f.manager, start: make(chan struct{}), allow: make(chan struct{})}
	streamer := NewAttachmentStreamer(f.repo, map[string]AttachmentFetcher{f.account.ID: gated}, nil)
	type attachmentResult struct {
		bytes []byte
		err   error
	}
	result := make(chan attachmentResult, 1)
	go func() {
		var out bytes.Buffer
		_, err := streamer.StreamAttachment(context.Background(), f.userID, oldAttachment.ID, &out)
		result <- attachmentResult{bytes: out.Bytes(), err: err}
	}()
	<-gated.start // old attachment and message metadata are captured before Worker acquisition
	finishUIDReuseRebuild(t, f, folder)
	close(gated.allow)
	read := <-result
	if !errors.Is(read.err, ErrUIDValidityChanged) || len(read.bytes) != 0 {
		t.Fatalf("queued stale attachment = %q, %v; want generation error and no bytes", read.bytes, read.err)
	}
	current := f.server.Mailbox("INBOX")
	if len(current.Messages) != 1 || strings.Contains(string(current.Messages[0].Raw), "old-generation-attachment") {
		t.Fatalf("unexpected reused UID fixture: %+v", current)
	}
}
