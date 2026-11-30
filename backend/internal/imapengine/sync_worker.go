package imapengine

import (
	"context"
	"errors"
	"fmt"
	"sort"
	"strings"
	"time"

	"github.com/emersion/go-imap/v2"
	"github.com/emersion/go-imap/v2/imapclient"

	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

// Initial-sync policy (docs/BLUEPRINT.md §2.3).
const (
	DefaultSyncDays     = 30
	SyncBatchSize       = 50
	SnippetPartBytes    = 4096
	SnippetFetchTimeout = 5 * time.Second
)

// SyncRepository is the repository slice the sync engine writes through (AGENTS.md 铁律 3).
type SyncRepository interface {
	ListThreadCandidates(ctx context.Context, userID, accountID string, limit int) ([]repository.ThreadCandidate, error)
	ListThreadCandidatesByMessageIDs(ctx context.Context, userID string, ids []string) ([]repository.ThreadCandidate, error)
	UpsertFolders(ctx context.Context, userID, accountID string, folders []repository.NewFolder) ([]repository.Folder, error)
	ListFoldersByAccount(ctx context.Context, userID, accountID string) ([]repository.Folder, error)
	UpdateFolderSyncState(ctx context.Context, userID, folderID string, uidValidity, uidNext, highestModSeq int64) error
	MarkAccountSynced(ctx context.Context, userID, accountID string, at int64) error
	InsertMessage(ctx context.Context, userID string, msg repository.MessageHeader) (*repository.MessageHeader, error)
	ReplaceMessageAttachments(ctx context.Context, userID, messageID string, items []repository.AttachmentRecord) error
	SaveMessageBody(ctx context.Context, userID, messageID, plainUTF8, htmlUTF8 string) error
	DeleteMessagesByFolder(ctx context.Context, userID, folderID string) error
	UpdateMessageFlagsBatch(ctx context.Context, userID, folderID string, changes []repository.UIDFlagUpdate) error
	MatchSenderRule(ctx context.Context, userID, fromAddress string) (*repository.SenderRule, error)
	SetMessageAICategory(ctx context.Context, userID, messageID, category string) error
	FolderByRole(ctx context.Context, userID, accountID, role string) (*repository.Folder, error)
	ApplyBatchAction(ctx context.Context, userID string, messageIDs []string, actionType string, targetFolderID string) error
}

// FolderMessageRebuildRepository stages one new UIDVALIDITY generation and
// atomically installs it only after the complete remote snapshot is fetched.
type FolderMessageRebuildRepository interface {
	BeginFolderMessageRebuild(ctx context.Context, userID, folderID string) (string, error)
	InsertFolderMessageRebuildMessage(ctx context.Context, userID, rebuildID string,
		message repository.MessageHeader, attachments []repository.AttachmentRecord) (*repository.MessageHeader, error)
	UpdateFolderMessageRebuildState(ctx context.Context, userID, rebuildID string,
		uidValidity, uidNext, highestModSeq int64) error
	ResetFolderMessageRebuildMessages(ctx context.Context, userID, rebuildID string) error
	CommitFolderMessageRebuild(ctx context.Context, userID, rebuildID string) (int, error)
	AbortFolderMessageRebuild(ctx context.Context, userID, rebuildID string) error
}

type rebuiltMessageReader interface {
	GetMessageByFolderUID(ctx context.Context, userID, folderID string, uid int64) (*repository.MessageHeader, error)
}

// SyncWorker runs the IMAP sync of one mailbox account.
type SyncWorker struct {
	repo              SyncRepository
	manager           *AccountConnManager
	account           *repository.Account
	onBatchStored     func(folderID string, count int) error
	rebuildID         string
	rebuildFolderID   string
	rebuildUIDs       []imap.UID
	rebuildCandidates []ThreadCandidate
	Now               func() time.Time
}

type fetchedHeader struct {
	MessageHeader
	FromName, FromAddress, ToJSON, CcJSON string
	BccJSON, ReplyToJSON, Snippet         string
	SentAt                                int64
}

// NewSyncWorker wires a worker to one account and its connection manager.
func NewSyncWorker(repo SyncRepository, manager *AccountConnManager, account *repository.Account) *SyncWorker {
	return &SyncWorker{repo: repo, manager: manager, account: account, Now: time.Now}
}

// SetOnBatchStored registers a callback after a batch stores one or more message rows.
// The callback runs synchronously on the sync goroutine and must return quickly.
func (w *SyncWorker) SetOnBatchStored(callback func(folderID string, count int) error) {
	if w != nil {
		w.onBatchStored = callback
	}
}

// SyncAccount discovers folders and runs initial sync (UIDValidity <= 0) or
// incremental sync (UIDValidity > 0) on every enabled folder.
func (w *SyncWorker) SyncAccount(ctx context.Context, userID, accountID string) error {
	return w.SyncAccountWithInboxHook(ctx, userID, accountID, nil)
}

// SyncAccountWithInboxHook syncs INBOX before other enabled folders and calls
// afterInbox once that folder's sync is complete. If no enabled INBOX exists,
// it calls the hook after syncing the remaining folders.
func (w *SyncWorker) SyncAccountWithInboxHook(ctx context.Context, userID, accountID string, afterInbox func()) error {
	if err := w.validate(userID, accountID); err != nil {
		return err
	}
	folders, err := w.discoverFolders(ctx, userID, accountID)
	if err != nil {
		return err
	}
	sort.SliceStable(folders, func(i, j int) bool {
		return folders[i].Role == "inbox" && folders[j].Role != "inbox"
	})
	inboxHookRun := false
	for i := range folders {
		if !folders[i].SyncEnabled {
			continue
		}
		if folders[i].UIDValidity > 0 {
			if err := w.SyncFolderIncremental(ctx, userID, w.account, &folders[i]); err != nil {
				return err
			}
		} else if err := w.SyncInitialFolder(ctx, userID, &folders[i]); err != nil {
			return err
		}
		if folders[i].Role == "inbox" && afterInbox != nil {
			afterInbox()
			inboxHookRun = true
		}
	}
	if afterInbox != nil && !inboxHookRun {
		afterInbox()
	}
	return w.repo.MarkAccountSynced(ctx, userID, accountID, w.now().UnixMilli())
}

func (w *SyncWorker) validate(userID, accountID string) error {
	if w == nil || w.repo == nil || w.manager == nil || w.account == nil {
		return fmt.Errorf("imapengine: sync worker is not configured")
	}
	if strings.TrimSpace(userID) == "" || strings.TrimSpace(accountID) == "" {
		return fmt.Errorf("imapengine: user id and account id are required")
	}
	if accountID != w.account.ID || userID != w.account.UserID {
		return fmt.Errorf("imapengine: sync worker belongs to another account")
	}
	return nil
}

func listOptions(client *imapclient.Client) *imap.ListOptions {
	caps := client.Caps()
	if caps.Has(imap.CapListExtended) || caps.Has(imap.CapIMAP4rev2) {
		return &imap.ListOptions{ReturnSpecialUse: true}
	}
	return nil
}

func (w *SyncWorker) discoverFolders(ctx context.Context, userID, accountID string) ([]repository.Folder, error) {
	var list []imap.ListData
	err := w.manager.WithWorker(ctx, func(client *imapclient.Client) error {
		opts := listOptions(client)
		items, err := client.List("", "*", opts).Collect()
		if err != nil && opts != nil {
			var imapErr *imap.Error
			if errors.As(err, &imapErr) {
				items, err = client.List("", "*", nil).Collect()
			}
		}
		if err != nil {
			return err
		}
		for _, item := range items {
			if item != nil {
				list = append(list, *item)
			}
		}
		return nil
	})
	if err != nil {
		return nil, fmt.Errorf("imapengine: list folders: %w", err)
	}
	infos := ClassifyListData(w.account.ProviderCode, list)
	folders := make([]repository.NewFolder, 0, len(infos))
	for _, info := range infos {
		folders = append(folders, repository.NewFolder{
			RemoteName: info.RemoteName, DisplayName: info.DisplayName,
			Role: info.Role, SyncEnabled: info.SyncEnabled,
			DemotedFrom: info.DemotedFrom,
		})
	}
	return w.repo.UpsertFolders(ctx, userID, accountID, folders)
}

// SyncInitialFolder runs the first sync of one folder in batches of SyncBatchSize.
func (w *SyncWorker) SyncInitialFolder(ctx context.Context, userID string, folder *repository.Folder) error {
	if err := w.validate(userID, w.account.ID); err != nil {
		return err
	}
	if folder == nil || strings.TrimSpace(folder.ID) == "" {
		return fmt.Errorf("imapengine: folder is required")
	}
	return w.manager.WithWorker(ctx, func(client *imapclient.Client) error {
		return w.syncInitialOnClient(ctx, client, userID, folder)
	})
}

func (w *SyncWorker) syncInitialOnClient(ctx context.Context, client *imapclient.Client, userID string, folder *repository.Folder) error {
	selected, err := client.Select(folder.RemoteName, selectOptions(client)).Wait()
	if err != nil {
		return fmt.Errorf("imapengine: select %s: %w", folder.RemoteName, err)
	}
	return w.syncInitialSelected(ctx, client, userID, folder, selected)
}

func (w *SyncWorker) syncInitialSelected(ctx context.Context, client *imapclient.Client, userID string,
	folder *repository.Folder, selected *imap.SelectData) error {
	uids, err := w.searchUIDs(client)
	if err != nil {
		return err
	}
	if w.rebuildID != "" {
		w.rebuildUIDs = uids
	}
	if err := w.syncUIDBatches(ctx, client, userID, folder, uids); err != nil {
		return err
	}
	if w.rebuildID == "" {
		if err := w.settleMovedPlaceholders(ctx, userID, folder, 1); err != nil {
			return err
		}
	}
	return w.updateFolderSyncState(ctx, userID, folder.ID,
		int64(selected.UIDValidity), int64(selected.UIDNext), int64(selected.HighestModSeq))
}

func (w *SyncWorker) updateFolderSyncState(ctx context.Context, userID, folderID string,
	uidValidity, uidNext, highestModSeq int64) error {
	if w.rebuildID != "" {
		rebuilder, ok := w.repo.(FolderMessageRebuildRepository)
		if !ok {
			return fmt.Errorf("imapengine: repository cannot stage folder rebuilds")
		}
		return rebuilder.UpdateFolderMessageRebuildState(ctx, userID, w.rebuildID,
			uidValidity, uidNext, highestModSeq)
	}
	return w.repo.UpdateFolderSyncState(ctx, userID, folderID, uidValidity, uidNext, highestModSeq)
}

func (w *SyncWorker) syncUIDBatches(ctx context.Context, client *imapclient.Client, userID string, folder *repository.Folder, uids []imap.UID) error {
	for start := 0; start < len(uids); start += SyncBatchSize {
		end := start + SyncBatchSize
		if end > len(uids) {
			end = len(uids)
		}
		if err := w.syncBatch(ctx, client, userID, folder, uids[start:end]); err != nil {
			return err
		}
	}
	return nil
}

// searchUIDs returns the UIDs of the folder inside the account's sync window,
// oldest first. sync_days 0 means "everything", -1 selects the 30-day default.
func (w *SyncWorker) searchUIDs(client *imapclient.Client) ([]imap.UID, error) {
	criteria := &imap.SearchCriteria{}
	if days := w.syncDays(); days > 0 {
		criteria.Since = w.now().AddDate(0, 0, -days)
	}
	data, err := client.UIDSearch(criteria, nil).Wait()
	if err != nil {
		return nil, fmt.Errorf("imapengine: search uids: %w", err)
	}
	uids := data.AllUIDs()
	sortUIDs(uids)
	return uids, nil
}

// syncBatch fetches one batch of UIDs and stores every message it returns.
func (w *SyncWorker) syncBatch(ctx context.Context, client *imapclient.Client, userID string, folder *repository.Folder, uids []imap.UID) error {
	buffers, err := w.fetchBatch(client, uids)
	if err != nil {
		return err
	}
	stored := 0
	var storeErr error
	for _, buf := range buffers {
		if buf == nil || buf.UID == 0 {
			continue
		}
		persisted, err := w.storeMessage(ctx, userID, folder, buf)
		if persisted {
			stored++
		}
		if err != nil {
			storeErr = err
			break
		}
	}
	if stored > 0 && w.rebuildID == "" && w.onBatchStored != nil {
		if err := w.onBatchStored(folder.ID, stored); err != nil {
			return errors.Join(storeErr, fmt.Errorf("imapengine: batch stored callback: %w", err))
		}
	}
	return storeErr
}

// fetchBatch runs the header-only FETCH of one batch. The preview is fetched in
// a second, optional round trip so a server that rejects a partial body section
// still yields a complete envelope.
func (w *SyncWorker) fetchBatch(client *imapclient.Client, uids []imap.UID) ([]*imapclient.FetchMessageBuffer, error) {
	options := &imap.FetchOptions{
		UID: true, Flags: true, InternalDate: true, RFC822Size: true,
		Envelope:      true,
		BodyStructure: &imap.FetchItemBodyStructure{Extended: true},
		BodySection: []*imap.FetchItemBodySection{{
			Specifier: imap.PartSpecifierHeader,
			HeaderFields: []string{"Message-ID", "In-Reply-To", "References",
				"X-GM-MSGID", "X-GM-THRID"},
			Peek: true,
		}},
	}
	buffers, err := client.Fetch(imap.UIDSetNum(uids...), options).Collect()
	if err != nil {
		return nil, fmt.Errorf("imapengine: fetch headers: %w", err)
	}
	w.attachSnippets(client, buffers)
	return buffers, nil
}

// syncDays returns the sync window of the account in days; 0 means everything.
func (w *SyncWorker) syncDays() int {
	switch days := w.account.SyncDays; {
	case days < 0:
		return DefaultSyncDays
	default:
		return days
	}
}
func (w *SyncWorker) now() time.Time {
	if w.Now != nil {
		return w.Now()
	}
	return time.Now()
}
