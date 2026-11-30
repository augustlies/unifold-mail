package search

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/emersion/go-imap/v2"
	"github.com/emersion/go-imap/v2/imapclient"

	"github.com/unifold-project/unifold/backend/internal/db/repository"
	"github.com/unifold-project/unifold/backend/internal/imapengine"
)

const (
	RemoteSearchLimit   = 50
	RemoteSearchTimeout = 30 * time.Second
)

// RemoteSearcher runs the IMAP pass of a remote search on the account's worker connection.
type RemoteSearcher interface {
	SearchRemote(ctx context.Context, userID, accountID, folderID, query string) ([]int64, error)
	FetchRemoteHeaders(ctx context.Context, userID, accountID, folderID string, uids []int64) ([]repository.MessageHeader, error)
}

func (e *Engine) searchRemote(ctx context.Context, userID string, req SearchRequest, query string) (*SearchResult, error) {
	local := req
	local.Remote = false
	result, err := e.SearchMessages(ctx, userID, local)
	if err != nil {
		return nil, err
	}
	result.Engine = "remote"
	result.TotalExact = false
	result.Total = len(result.Messages)
	if e.Remote == nil {
		return result, nil
	}
	accounts, err := e.remoteAccounts(ctx, userID, req.AccountID)
	if err != nil {
		return nil, err
	}
	seen := make(map[string]struct{}, len(result.Messages))
	for _, msg := range result.Messages {
		seen[dedupKeyOf(msg.MessageHeader)] = struct{}{}
	}
	for _, account := range accounts {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		fetched, capped, err := e.remoteAccount(ctx, userID, account.ID, req, query)
		result.HasMore = result.HasMore || capped
		if err != nil {
			result.RemoteSkipped = append(result.RemoteSkipped, account.ID)
			continue
		}
		for _, hit := range fetched {
			key := dedupKeyOf(hit.header)
			if req.dedupEnabled() {
				if _, ok := seen[key]; ok {
					continue
				}
				seen[key] = struct{}{}
			}
			loc := repository.MessageLocation{AccountID: hit.header.AccountID, FolderID: hit.header.FolderID, FolderRole: hit.role}
			result.Messages = append(result.Messages, repository.MessageSummary{MessageHeader: hit.header, Locations: []repository.MessageLocation{loc}})
		}
	}
	result.HasMore = result.HasMore || len(result.Messages) > req.Limit
	if len(result.Messages) > req.Limit {
		result.Messages = result.Messages[:req.Limit]
	}
	result.Total = len(result.Messages)
	if err := e.fillLocationsAndThreads(ctx, userID, result.Messages, req.dedupEnabled()); err != nil {
		return nil, err
	}
	return result, nil
}

func (e *Engine) remoteAccounts(ctx context.Context, userID, accountID string) ([]repository.Account, error) {
	accountID = strings.TrimSpace(accountID)
	if accountID != "" && !strings.EqualFold(accountID, repository.AccountFilterAll) {
		account, err := e.repo.GetAccount(ctx, userID, accountID)
		if err != nil {
			return nil, err
		}
		return []repository.Account{*account}, nil
	}
	return e.repo.ListAccounts(ctx, userID)
}

// remoteHit is one remote match together with the role of the folder it was
// found in, so the caller reports the real location instead of "inbox".
type remoteHit struct {
	header repository.MessageHeader
	role   string
}

// remoteAccount searches the synced folders of one mailbox. The trash and junk
// folders are skipped unless the request asks for that role or names the folder
// explicitly, so a remote pass never surfaces mail the unified inbox hides.
func (e *Engine) remoteAccount(ctx context.Context, userID, accountID string, req SearchRequest, query string) ([]remoteHit, bool, error) {
	ctx, cancel := context.WithTimeout(ctx, RemoteSearchTimeout)
	defer cancel()
	capped := false
	folders, err := e.repo.ListFoldersByAccount(ctx, userID, accountID)
	if err != nil {
		return nil, capped, err
	}
	stored := make([]remoteHit, 0, 8)
	for _, folder := range folders {
		if !folder.SyncEnabled || remoteFolderHidden(folder, req) {
			continue
		}
		uids, err := e.Remote.SearchRemote(ctx, userID, accountID, folder.ID, query)
		if err != nil {
			return nil, capped, err
		}
		capped = capped || len(uids) >= RemoteSearchLimit
		if len(uids) == 0 {
			continue
		}
		messages, err := e.Remote.FetchRemoteHeaders(ctx, userID, accountID, folder.ID, uids)
		if err != nil {
			return nil, capped, err
		}
		for _, msg := range messages {
			if req.UnreadOnly && msg.IsRead {
				continue
			}
			if strings.EqualFold(strings.TrimSpace(req.FolderRole), "starred") && !msg.IsStarred {
				continue
			}
			if category := strings.TrimSpace(req.Category); category != "" && !strings.EqualFold(category, msg.AICategory) {
				continue
			}
			stored = append(stored, remoteHit{header: msg, role: folder.Role})
		}
	}
	return stored, capped, nil
}

// remoteFolderHidden reports whether a remote pass must skip one folder: the
// trash and junk roles stay hidden unless the request asks for that role or for
// that very folder.
func remoteFolderHidden(folder repository.Folder, req SearchRequest) bool {
	folderID := strings.TrimSpace(req.FolderID)
	if folderID != "" && folder.ID != folderID {
		return true
	}

	folderRole := strings.ToLower(strings.TrimSpace(req.FolderRole))
	role := strings.ToLower(strings.TrimSpace(folder.Role))
	if folderRole != "" {
		if folderRole == "starred" {
			return role == "trash" || role == "junk"
		}
		return role != folderRole
	}
	if folderID != "" {
		return false
	}
	return role == "trash" || role == "junk" || role == "drafts"
}

// WorkerRemoteSearcher executes UID SEARCH and header FETCH on the account's worker connection.
type WorkerRemoteSearcher struct {
	Repo     *repository.Repository
	Managers map[string]*imapengine.AccountConnManager
}

func (s *WorkerRemoteSearcher) SearchRemote(ctx context.Context, userID, accountID, folderID, query string) ([]int64, error) {
	manager, folder, err := s.target(ctx, userID, accountID, folderID)
	if err != nil {
		return nil, err
	}
	var uids []imap.UID
	err = manager.WithWorker(ctx, func(client *imapclient.Client) error {
		if _, err := client.Select(folder.RemoteName, nil).Wait(); err != nil {
			return fmt.Errorf("search: select %s: %w", folder.RemoteName, err)
		}
		data, err := client.UIDSearch(&imap.SearchCriteria{Text: []string{query}}, nil).Wait()
		if err != nil {
			hdr := []imap.SearchCriteriaHeaderField{{Key: "Subject", Value: query}}
			data, err = client.UIDSearch(&imap.SearchCriteria{Header: hdr}, nil).Wait()
		}
		if err != nil {
			return fmt.Errorf("search: remote search: %w", err)
		}
		uids = data.AllUIDs()
		return nil
	})
	if err != nil {
		return nil, err
	}
	if len(uids) > RemoteSearchLimit {
		uids = uids[len(uids)-RemoteSearchLimit:]
	}
	out := make([]int64, 0, len(uids))
	for _, uid := range uids {
		out = append(out, int64(uid))
	}
	return out, nil
}

func (s *WorkerRemoteSearcher) FetchRemoteHeaders(ctx context.Context, userID, accountID, folderID string, uids []int64) ([]repository.MessageHeader, error) {
	manager, folder, err := s.target(ctx, userID, accountID, folderID)
	if err != nil {
		return nil, err
	}
	var buffers []*imapclient.FetchMessageBuffer
	err = manager.WithWorker(ctx, func(client *imapclient.Client) error {
		if _, err := client.Select(folder.RemoteName, nil).Wait(); err != nil {
			return fmt.Errorf("search: select %s: %w", folder.RemoteName, err)
		}
		set := make(imap.UIDSet, 0, len(uids))
		for _, uid := range uids {
			set.AddNum(imap.UID(uid))
		}
		var fetchErr error
		buffers, fetchErr = client.Fetch(set, &imap.FetchOptions{
			UID: true, Flags: true, InternalDate: true, RFC822Size: true, Envelope: true,
			BodyStructure: &imap.FetchItemBodyStructure{Extended: true},
			BodySection: []*imap.FetchItemBodySection{{
				Specifier:    imap.PartSpecifierHeader,
				HeaderFields: []string{"Message-ID", "In-Reply-To", "References", "X-GM-MSGID", "X-GM-THRID"},
				Peek:         true,
			}},
		}).Collect()
		return fetchErr
	})
	if err != nil {
		return nil, fmt.Errorf("search: fetch remote headers: %w", err)
	}
	stored := make([]repository.MessageHeader, 0, len(buffers))
	for _, buf := range buffers {
		if buf == nil || buf.UID == 0 {
			continue
		}
		msg, err := s.storeRemoteBuffer(ctx, userID, accountID, folder.ID, buf)
		if err != nil {
			return nil, err
		}
		stored = append(stored, *msg)
	}
	return stored, nil
}

func (s *WorkerRemoteSearcher) storeRemoteBuffer(ctx context.Context, userID, accountID, folderID string, buf *imapclient.FetchMessageBuffer) (*repository.MessageHeader, error) {
	row := buildRemoteRow(accountID, folderID, buf)
	threadID, err := imapengine.ResolveThreadID(ctx, remoteThreadRepo{s.Repo}, userID, accountID, &imapengine.MessageHeader{
		MessageID: row.MessageID, XGMMsgID: row.XGMMsgID, XGMThrid: row.XGMThrid,
		InReplyTo: row.InReplyTo, ReferencesHeader: row.ReferencesHeader,
		Subject: row.Subject, ReceivedAt: row.ReceivedAt,
	})
	if err != nil {
		return nil, err
	}
	row.ThreadID = threadID
	atts := imapengine.ParseBodyStructure(buf.BodyStructure)
	row.HasAttachments = len(atts) > 0
	names, records := make([]string, 0, len(atts)), make([]repository.AttachmentRecord, 0, len(atts))
	for _, a := range atts {
		if n := strings.TrimSpace(a.Filename); n != "" {
			names = append(names, n)
		}
		records = append(records, repository.AttachmentRecord{
			PartID: a.PartID, Filename: a.Filename, ContentType: a.ContentType,
			Encoding: a.Encoding, SizeBytes: a.SizeBytes, ContentID: a.ContentID, IsInline: a.IsInline,
		})
	}
	row.AttachmentNames = strings.Join(names, " ")
	stored, err := s.Repo.InsertMessage(ctx, userID, row)
	if err != nil {
		return nil, err
	}
	return stored, s.Repo.ReplaceMessageAttachments(ctx, userID, stored.ID, records)
}

func (s *WorkerRemoteSearcher) target(ctx context.Context, userID, accountID, folderID string) (*imapengine.AccountConnManager, repository.Folder, error) {
	if s == nil || s.Repo == nil || s.Managers[accountID] == nil {
		return nil, repository.Folder{}, fmt.Errorf("%w: no connection manager for account %s", ErrInvalidSearch, accountID)
	}
	folders, err := s.Repo.ListFoldersByAccount(ctx, userID, accountID)
	if err != nil {
		return nil, repository.Folder{}, err
	}
	for _, f := range folders {
		if f.ID == folderID {
			return s.Managers[accountID], f, nil
		}
	}
	return nil, repository.Folder{}, fmt.Errorf("folder %s: %w", folderID, repository.ErrNotFound)
}
