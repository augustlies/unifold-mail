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
	InsertMessage(ctx context.Context, userID string, msg repository.MessageHeader) (*repository.MessageHeader, error)
	ReplaceMessageAttachments(ctx context.Context, userID, messageID string, items []repository.AttachmentRecord) error
	SaveMessageBody(ctx context.Context, userID, messageID, plainUTF8, htmlUTF8 string) error
	ListRecentUnfetchedMessages(ctx context.Context, userID, accountID string, sinceMillis int64, limit int) ([]repository.MessageHeader, error)
	DeleteMessagesByFolder(ctx context.Context, userID, folderID string) error
	UpdateMessageFlagsBatch(ctx context.Context, userID, folderID string, changes []repository.UIDFlagUpdate) error
}

// SyncWorker runs the IMAP sync of one mailbox account.
type SyncWorker struct {
	repo    SyncRepository
	manager *AccountConnManager
	account *repository.Account
	Now     func() time.Time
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

// SyncAccount discovers folders and runs initial sync (UIDValidity <= 0) or
// incremental sync (UIDValidity > 0) on every enabled folder.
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
		if folders[i].UIDValidity > 0 {
			if err := w.SyncFolderIncremental(ctx, userID, w.account, &folders[i]); err != nil {
				return err
			}
			continue
		}
		if err := w.SyncInitialFolder(ctx, userID, &folders[i]); err != nil {
			return err
		}
	}
	return nil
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
	uids, err := w.searchUIDs(client)
	if err != nil {
		return err
	}
	if err := w.syncUIDBatches(ctx, client, userID, folder, uids); err != nil {
		return err
	}
	return w.repo.UpdateFolderSyncState(ctx, userID, folder.ID,
		int64(selected.UIDValidity), int64(selected.UIDNext), int64(selected.HighestModSeq))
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
			HeaderFields: []string{"Message-ID", "In-Reply-To", "References",
				"X-GM-MSGID", "X-GM-THRID"},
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
		SizeBytes:  buf.RFC822Size, SentAt: header.SentAt,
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
