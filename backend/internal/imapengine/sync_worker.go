package imapengine

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/emersion/go-imap/v2"
	"github.com/emersion/go-imap/v2/imapclient"

	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

// Initial-sync policy (docs/BLUEPRINT.md §2.3). The first sync of a folder only
// pulls envelopes and a short preview; the body is fetched later by the
// background backfill, keeping the first run inside the 1 vCPU / 1GB budget.
const (
	// DefaultSyncDays is the window used when an account leaves sync_days at
	// its -1 default; 0 means "everything the server has".
	DefaultSyncDays = 30
	// SyncBatchSize is how many UIDs one FETCH round trip covers.
	SyncBatchSize = 50
	// SnippetPartBytes is how much of the plain-text part is fetched for the
	// 150-character preview.
	SnippetPartBytes = 4096
	// SnippetFetchTimeout bounds the optional preview fetch of one batch, so a
	// server that ignores BODY.PEEK[<part>]<0.4096> cannot stall the sync.
	SnippetFetchTimeout = 5 * time.Second
)

// SyncRepository is the slice of the repository the sync engine writes through.
// Every method is scoped to one user (AGENTS.md 铁律 3).
type SyncRepository interface {
	ListThreadCandidates(ctx context.Context, userID, accountID string, limit int) ([]repository.ThreadCandidate, error)
	ListThreadCandidatesByMessageIDs(ctx context.Context, userID string, ids []string) ([]repository.ThreadCandidate, error)
	UpsertFolders(ctx context.Context, userID, accountID string, folders []repository.NewFolder) ([]repository.Folder, error)
	ListFoldersByAccount(ctx context.Context, userID, accountID string) ([]repository.Folder, error)
	UpdateFolderSyncState(ctx context.Context, userID, folderID string, uidValidity, uidNext, highestModSeq int64) error
	InsertMessage(ctx context.Context, userID string, msg repository.MessageHeader) (*repository.MessageHeader, error)
	ReplaceMessageAttachments(ctx context.Context, userID, messageID string, items []repository.AttachmentRecord) error
	SaveMessageBody(ctx context.Context, userID, messageID, plainUTF8, htmlUTF8 string) error
	ListRecentUnfetchedMessages(ctx context.Context, userID, accountID string, sinceMillis int64, limit int) ([]repository.MessageHeader, error)
}

// SyncWorker runs the IMAP sync of one mailbox account. The connection manager
// owns the two connections; the worker only borrows the worker slot.
type SyncWorker struct {
	repo    SyncRepository
	manager *AccountConnManager
	account *repository.Account
	// Now is the clock used for the SINCE window and the backfill cutoff; the
	// tests replace it to keep the fixtures deterministic.
	Now func() time.Time
}

// fetchedHeader is one message as the sync engine reads it: the threading
// identifiers the resolver needs plus the envelope fields stored in messages.
type fetchedHeader struct {
	MessageHeader
	FromName, FromAddress string
	ToJSON, CcJSON        string
	BccJSON, ReplyToJSON  string
	Snippet               string
}

// NewSyncWorker wires a worker to one account and its connection manager.
func NewSyncWorker(repo SyncRepository, manager *AccountConnManager, account *repository.Account) *SyncWorker {
	return &SyncWorker{repo: repo, manager: manager, account: account, Now: time.Now}
}

// SyncAccount is the entry point of one account sync: it discovers the folders,
// stores them with their role and sync flag, then runs the initial sync of every
// folder that is enabled. Gmail's All Mail and Important labels arrive with
// sync_enabled = 0 and are skipped, which is what keeps a message from being
// stored three times.
func (w *SyncWorker) SyncAccount(ctx context.Context, userID, accountID string) error {
	if err := w.validate(userID, accountID); err != nil {
		return err
	}
	folders, err := w.discoverFolders(ctx, userID, accountID)
	if err != nil {
		return err
	}
	for i := range folders {
		if !folders[i].SyncEnabled {
			continue
		}
		if err := w.SyncInitialFolder(ctx, userID, &folders[i]); err != nil {
			return err
		}
	}
	return nil
}

// validate rejects a worker that was wired to another account, so a caller
// cannot sync one mailbox through another mailbox's connections.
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

// discoverFolders lists the remote mailboxes and stores them with their role and
// sync flag. The classification happens once, here, so the Gmail duplicate
// filter is decided at discovery time.
func (w *SyncWorker) discoverFolders(ctx context.Context, userID, accountID string) ([]repository.Folder, error) {
	var list []imap.ListData
	err := w.manager.WithWorker(ctx, func(client *imapclient.Client) error {
		items, err := client.List("", "*", &imap.ListOptions{ReturnSpecialUse: true}).Collect()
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
		})
	}
	return w.repo.UpsertFolders(ctx, userID, accountID, folders)
}

// SyncInitialFolder runs the first sync of one folder: it selects the mailbox,
// searches the UIDs inside the account's sync window and stores the envelopes in
// batches of SyncBatchSize. Only headers, flags and a short preview are fetched;
// the body stays in message_bodies until the backfill or the reader asks for it.
func (w *SyncWorker) SyncInitialFolder(ctx context.Context, userID string, folder *repository.Folder) error {
	if err := w.validate(userID, w.account.ID); err != nil {
		return err
	}
	if folder == nil || strings.TrimSpace(folder.ID) == "" {
		return fmt.Errorf("imapengine: folder is required")
	}
	return w.manager.WithWorker(ctx, func(client *imapclient.Client) error {
		selected, err := client.Select(folder.RemoteName, nil).Wait()
		if err != nil {
			return fmt.Errorf("imapengine: select %s: %w", folder.RemoteName, err)
		}
		uids, err := w.searchUIDs(client)
		if err != nil {
			return err
		}
		for start := 0; start < len(uids); start += SyncBatchSize {
			end := start + SyncBatchSize
			if end > len(uids) {
				end = len(uids)
			}
			if err := w.syncBatch(ctx, client, userID, folder, uids[start:end]); err != nil {
				return err
			}
		}
		return w.repo.UpdateFolderSyncState(ctx, userID, folder.ID,
			int64(selected.UIDValidity), int64(selected.UIDNext), int64(selected.HighestModSeq))
	})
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
	for _, buf := range buffers {
		if buf == nil || buf.UID == 0 {
			continue
		}
		if err := w.storeMessage(ctx, userID, folder, buf); err != nil {
			return err
		}
	}
	return nil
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
			Specifier:    imap.PartSpecifierHeader,
			HeaderFields: []string{"Message-ID", "In-Reply-To", "References"},
			Peek:         true,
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

// storeMessage turns one FETCH result into a messages row plus its attachment
// metadata. The thread id is resolved before the insert, so the row is stored
// with its final conversation.
func (w *SyncWorker) storeMessage(ctx context.Context, userID string, folder *repository.Folder, buf *imapclient.FetchMessageBuffer) error {
	header := w.messageHeader(buf)
	threadID, err := ResolveThreadID(ctx, syncThreadRepo{w.repo}, userID, w.account.ID, &header.MessageHeader)
	if err != nil {
		return err
	}
	row := repository.MessageHeader{
		AccountID: w.account.ID, FolderID: folder.ID, RemoteUID: int64(buf.UID),
		ModSeq: int64(buf.ModSeq), MessageID: header.MessageID,
		XGMMsgID: header.XGMMsgID, XGMThrid: header.XGMThrid, ThreadID: threadID,
		InReplyTo: header.InReplyTo, ReferencesHeader: header.ReferencesHeader,
		Subject: header.Subject, FromName: header.FromName,
		FromAddress: header.FromAddress, ToJSON: header.ToJSON,
		CcJSON: header.CcJSON, BccJSON: header.BccJSON,
		ReplyToJSON: header.ReplyToJSON, Snippet: header.Snippet,
		BodyFetched: false, IsRead: hasFlag(buf.Flags, imap.FlagSeen),
		IsStarred:  hasFlag(buf.Flags, imap.FlagFlagged),
		IsAnswered: hasFlag(buf.Flags, imap.FlagAnswered),
		IsDraft:    hasFlag(buf.Flags, imap.FlagDraft),
		SizeBytes:  buf.RFC822Size, SentAt: header.ReceivedAt,
		ReceivedAt: header.ReceivedAt,
	}
	attachments := ParseBodyStructure(buf.BodyStructure)
	row.HasAttachments = len(attachments) > 0
	row.AttachmentNames = attachmentNames(attachments)
	stored, err := w.repo.InsertMessage(ctx, userID, row)
	if err != nil {
		return err
	}
	return w.repo.ReplaceMessageAttachments(ctx, userID, stored.ID, attachmentRecords(attachments))
}

// attachSnippets fills the plain-text preview of every fetched message. The
// fetch is best effort: a failure leaves the snippet empty instead of failing
// the sync, because the preview is a convenience, not the message.
func (w *SyncWorker) attachSnippets(client *imapclient.Client, buffers []*imapclient.FetchMessageBuffer) {
	parts := make(map[imap.UID]BodyPart, len(buffers))
	uids := make([]imap.UID, 0, len(buffers))
	for _, buf := range buffers {
		if buf == nil || buf.UID == 0 {
			continue
		}
		part, ok := plainTextPart(buf.BodyStructure)
		if !ok {
			continue
		}
		parts[buf.UID] = part
		uids = append(uids, buf.UID)
	}
	if len(uids) == 0 {
		return
	}
	sections := make([]*imap.FetchItemBodySection, 0, len(uids))
	for _, uid := range uids {
		sections = append(sections, &imap.FetchItemBodySection{
			Part:    partPath(parts[uid].PartID),
			Partial: &imap.SectionPartial{Offset: 0, Size: SnippetPartBytes},
			Peek:    true,
		})
	}
	ctx, cancel := context.WithTimeout(context.Background(), SnippetFetchTimeout)
	defer cancel()
	unhook := closeOnCancel(ctx, client)
	defer unhook()

	fetched, err := client.Fetch(imap.UIDSetNum(uids...),
		&imap.FetchOptions{UID: true, BodySection: sections}).Collect()
	if err != nil {
		return
	}
	byUID := make(map[imap.UID][]byte, len(fetched))
	for _, buf := range fetched {
		if buf == nil || len(buf.BodySection) == 0 {
			continue
		}
		byUID[buf.UID] = buf.BodySection[0].Bytes
	}
	for _, buf := range buffers {
		raw, ok := byUID[buf.UID]
		if !ok {
			continue
		}
		part := parts[buf.UID]
		buf.BodySection = append(buf.BodySection, imapclient.FetchBodySectionBuffer{
			Section: &imap.FetchItemBodySection{Part: partPath(part.PartID), Peek: true},
			Bytes:   decodeCharset(part.Charset, raw),
		})
	}
}

// syncThreadRepo adapts the sync repository to ThreadRepository. The engine
// keeps its own candidate struct so it does not depend on the database package,
// so the adapter copies the fields the resolver reads.
type syncThreadRepo struct{ repo SyncRepository }

// ErrSyncUnsupported marks a folder the server refuses to select.
var ErrSyncUnsupported = errors.New("imapengine: folder cannot be selected")
