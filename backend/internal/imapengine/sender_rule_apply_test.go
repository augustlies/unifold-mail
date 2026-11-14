package imapengine

import (
	"context"
	"errors"
	"testing"

	"github.com/emersion/go-imap/v2"
	"github.com/emersion/go-imap/v2/imapclient"

	"github.com/unifold-project/unifold/backend/internal/db/repository"
	"github.com/unifold-project/unifold/backend/pkg/fakemail"
)

type fakeSenderRuleRepo struct {
	SyncRepository
	rule       *repository.SenderRule
	matchErr   error
	folders    map[string]*repository.Folder
	folderErr  error
	setCatErr  error
	moveErr    error
	matched    bool
	setCat     string
	movedTo    string
	movedIDs   []string
	movedType  string
	insertedID string
}

func (f *fakeSenderRuleRepo) ListThreadCandidates(context.Context, string, string, int) ([]repository.ThreadCandidate, error) {
	return nil, nil
}
func (f *fakeSenderRuleRepo) ListThreadCandidatesByMessageIDs(context.Context, string, []string) ([]repository.ThreadCandidate, error) {
	return nil, nil
}
func (f *fakeSenderRuleRepo) InsertMessage(_ context.Context, _ string, msg repository.MessageHeader) (*repository.MessageHeader, error) {
	msg.ID = f.insertedID
	if msg.ID == "" {
		msg.ID = "msg-1"
	}
	return &msg, nil
}
func (f *fakeSenderRuleRepo) ReplaceMessageAttachments(context.Context, string, string, []repository.AttachmentRecord) error {
	return nil
}
func (f *fakeSenderRuleRepo) MatchSenderRule(context.Context, string, string) (*repository.SenderRule, error) {
	f.matched = true
	if f.matchErr != nil {
		return nil, f.matchErr
	}
	return f.rule, nil
}
func (f *fakeSenderRuleRepo) SetMessageAICategory(_ context.Context, _, _, category string) error {
	if f.setCatErr != nil {
		return f.setCatErr
	}
	f.setCat = category
	return nil
}
func (f *fakeSenderRuleRepo) FolderByRole(_ context.Context, _, _, role string) (*repository.Folder, error) {
	if f.folderErr != nil {
		return nil, f.folderErr
	}
	if fld, ok := f.folders[role]; ok {
		return fld, nil
	}
	return nil, repository.ErrNotFound
}
func (f *fakeSenderRuleRepo) ApplyBatchAction(_ context.Context, _ string, messageIDs []string, actionType, targetFolderID string) error {
	if f.moveErr != nil {
		return f.moveErr
	}
	f.movedIDs = append([]string(nil), messageIDs...)
	f.movedType = actionType
	f.movedTo = targetFolderID
	return nil
}

func testSyncWorker(repo SyncRepository) *SyncWorker {
	return &SyncWorker{
		repo:    repo,
		account: &repository.Account{ID: "acc-1", UserID: "user-1"},
	}
}

func TestApplySenderRuleMatrix(t *testing.T) {
	ctx := context.Background()
	folders := map[string]*repository.Folder{
		"inbox": {ID: "fld-inbox", Role: "inbox"},
		"junk":  {ID: "fld-junk", Role: "junk"},
	}

	t.Run("junk_in_inbox_moves_to_junk", func(t *testing.T) {
		repo := &fakeSenderRuleRepo{rule: &repository.SenderRule{Target: "junk"}, folders: folders}
		testSyncWorker(repo).applySenderRule(ctx, "user-1", folders["inbox"], &repository.MessageHeader{
			ID: "m1", AccountID: "acc-1", FromAddress: "a@example.test",
		})
		if repo.movedType != repository.ActionMove || repo.movedTo != "fld-junk" || len(repo.movedIDs) != 1 || repo.movedIDs[0] != "m1" {
			t.Fatalf("unexpected move: type=%s to=%s ids=%v", repo.movedType, repo.movedTo, repo.movedIDs)
		}
		if repo.setCat != "" {
			t.Fatalf("expected no category set, got %q", repo.setCat)
		}
	})

	t.Run("category_in_inbox_sets_category", func(t *testing.T) {
		repo := &fakeSenderRuleRepo{rule: &repository.SenderRule{Target: "billing"}, folders: folders}
		testSyncWorker(repo).applySenderRule(ctx, "user-1", folders["inbox"], &repository.MessageHeader{
			ID: "m1", AccountID: "acc-1", FromAddress: "a@example.test",
		})
		if repo.setCat != "billing" {
			t.Fatalf("expected billing, got %q", repo.setCat)
		}
		if repo.movedTo != "" {
			t.Fatalf("expected no move, got %q", repo.movedTo)
		}
	})

	t.Run("category_in_junk_sets_category_and_moves_to_inbox", func(t *testing.T) {
		repo := &fakeSenderRuleRepo{rule: &repository.SenderRule{Target: "important"}, folders: folders}
		testSyncWorker(repo).applySenderRule(ctx, "user-1", folders["junk"], &repository.MessageHeader{
			ID: "m1", AccountID: "acc-1", FromAddress: "a@example.test",
		})
		if repo.setCat != "important" {
			t.Fatalf("expected important, got %q", repo.setCat)
		}
		if repo.movedType != repository.ActionMove || repo.movedTo != "fld-inbox" {
			t.Fatalf("expected move to inbox, got type=%s to=%s", repo.movedType, repo.movedTo)
		}
	})

	t.Run("junk_already_in_junk_noop", func(t *testing.T) {
		repo := &fakeSenderRuleRepo{rule: &repository.SenderRule{Target: "junk"}, folders: folders}
		testSyncWorker(repo).applySenderRule(ctx, "user-1", folders["junk"], &repository.MessageHeader{
			ID: "m1", AccountID: "acc-1", FromAddress: "a@example.test",
		})
		if repo.movedTo != "" || repo.setCat != "" {
			t.Fatalf("expected noop, got move=%q cat=%q", repo.movedTo, repo.setCat)
		}
	})

	t.Run("no_rule_noop", func(t *testing.T) {
		repo := &fakeSenderRuleRepo{folders: folders}
		testSyncWorker(repo).applySenderRule(ctx, "user-1", folders["inbox"], &repository.MessageHeader{
			ID: "m1", AccountID: "acc-1", FromAddress: "a@example.test",
		})
		if repo.movedTo != "" || repo.setCat != "" {
			t.Fatalf("expected noop, got move=%q cat=%q", repo.movedTo, repo.setCat)
		}
	})

	t.Run("no_junk_folder_skips", func(t *testing.T) {
		repo := &fakeSenderRuleRepo{
			rule:    &repository.SenderRule{Target: "junk"},
			folders: map[string]*repository.Folder{"inbox": folders["inbox"]},
		}
		testSyncWorker(repo).applySenderRule(ctx, "user-1", folders["inbox"], &repository.MessageHeader{
			ID: "m1", AccountID: "acc-1", FromAddress: "a@example.test",
		})
		if repo.movedTo != "" {
			t.Fatalf("expected no move when junk missing, got %q", repo.movedTo)
		}
	})

	t.Run("empty_from_address_skips", func(t *testing.T) {
		repo := &fakeSenderRuleRepo{rule: &repository.SenderRule{Target: "junk"}, folders: folders}
		testSyncWorker(repo).applySenderRule(ctx, "user-1", folders["inbox"], &repository.MessageHeader{
			ID: "m1", AccountID: "acc-1", FromAddress: "   ",
		})
		if repo.matched {
			t.Fatal("expected MatchSenderRule not called for empty FromAddress")
		}
	})

	for _, role := range []string{"sent", "custom"} {
		t.Run("non_inbox_junk_role_"+role+"_skips", func(t *testing.T) {
			repo := &fakeSenderRuleRepo{rule: &repository.SenderRule{Target: "junk"}, folders: folders}
			testSyncWorker(repo).applySenderRule(ctx, "user-1", &repository.Folder{ID: "fld-" + role, Role: role}, &repository.MessageHeader{
				ID: "m1", AccountID: "acc-1", FromAddress: "a@example.test",
			})
			if repo.matched {
				t.Fatalf("expected MatchSenderRule not called for role %q", role)
			}
		})
	}

	t.Run("repo_error_does_not_fail_storeMessage", func(t *testing.T) {
		repo := &fakeSenderRuleRepo{
			matchErr: errors.New("boom"),
			folders:  folders,
		}
		w := testSyncWorker(repo)
		buf := &imapclient.FetchMessageBuffer{
			UID: 1,
			Envelope: &imap.Envelope{
				Subject: "hello",
				From:    []imap.Address{{Mailbox: "a", Host: "example.test"}},
			},
		}
		if err := w.storeMessage(ctx, "user-1", folders["inbox"], buf); err != nil {
			t.Fatalf("storeMessage returned err: %v", err)
		}
	})
}

func TestSyncAccountAppliesSenderRuleToJunk(t *testing.T) {
	ctx := context.Background()
	f := newSyncFixture(t)
	f.server.AddMailbox("Junk", []string{`\Junk`}, 2)
	f.server.AddMessage("INBOX", fakemail.Message{
		Subject:   "spam from rule",
		From:      "a@example.test",
		To:      "user@example.test",
	})
	if _, err := f.repo.UpsertSenderRule(ctx, f.userID, "a@example.test", "junk"); err != nil {
		t.Fatalf("UpsertSenderRule: %v", err)
	}
	if err := f.worker.SyncAccount(ctx, f.userID, f.accountID); err != nil {
		t.Fatalf("SyncAccount: %v", err)
	}

	junkFolder, err := f.repo.FolderByRole(ctx, f.userID, f.accountID, "junk")
	if err != nil {
		t.Fatalf("FolderByRole junk: %v", err)
	}
	actions, err := f.repo.ListSyncActions(ctx, f.userID, f.accountID, 20)
	if err != nil {
		t.Fatalf("ListSyncActions: %v", err)
	}
	found := false
	for _, a := range actions {
		if a.ActionType == repository.ActionMove && a.TargetRemoteFolder == junkFolder.RemoteName {
			found = true
			break
		}
	}
	if !found {
		t.Fatalf("expected MOVE sync_action to junk folder %s, got %+v", junkFolder.ID, actions)
	}
}
