package search

import (
	"context"
	"encoding/json"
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
		fetched, err := e.remoteAccount(ctx, userID, account.ID, query)
		if err != nil {
			result.RemoteSkipped = append(result.RemoteSkipped, account.ID)
			continue
		}
		for _, msg := range fetched {
			key := dedupKeyOf(msg)
			if req.dedupEnabled() {
				if _, ok := seen[key]; ok {
					continue
				}
				seen[key] = struct{}{}
			}
			loc := repository.MessageLocation{AccountID: msg.AccountID, FolderID: msg.FolderID, FolderRole: "inbox"}
			result.Messages = append(result.Messages, repository.MessageSummary{MessageHeader: msg, Locations: []repository.MessageLocation{loc}})
		}
	}
	return result, e.fillLocationsAndThreads(ctx, userID, result.Messages, req.dedupEnabled())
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

func (e *Engine) remoteAccount(ctx context.Context, userID, accountID, query string) ([]repository.MessageHeader, error) {
	ctx, cancel := context.WithTimeout(ctx, RemoteSearchTimeout)
	defer cancel()
	folders, err := e.repo.ListFoldersByAccount(ctx, userID, accountID)
	if err != nil {
		return nil, err
	}
	stored := make([]repository.MessageHeader, 0, 8)
	for _, folder := range folders {
		if !folder.SyncEnabled {
			continue
		}
		uids, err := e.Remote.SearchRemote(ctx, userID, accountID, folder.ID, query)
		if err != nil {
			return nil, err
		}
		if len(uids) == 0 {
			continue
		}
		messages, err := e.Remote.FetchRemoteHeaders(ctx, userID, accountID, folder.ID, uids)
		if err != nil {
			return nil, err
		}
		stored = append(stored, messages...)
	}
	return stored, nil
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
// buildRemoteRow maps one FETCH buffer onto a messages row.
func buildRemoteRow(accountID, folderID string, buf *imapclient.FetchMessageBuffer) repository.MessageHeader {
	row := repository.MessageHeader{
		AccountID: accountID, FolderID: folderID, RemoteUID: int64(buf.UID),
		ModSeq: int64(buf.ModSeq), SizeBytes: buf.RFC822Size,
	}
	hasInternal, hasEnvDate := !buf.InternalDate.IsZero(), false
	if hasInternal {
		row.ReceivedAt = buf.InternalDate.UnixMilli()
	}
	for _, flag := range buf.Flags {
		switch strings.ToLower(string(flag)) {
		case strings.ToLower(string(imap.FlagSeen)):
			row.IsRead = true
		case strings.ToLower(string(imap.FlagFlagged)):
			row.IsStarred = true
		case strings.ToLower(string(imap.FlagAnswered)):
			row.IsAnswered = true
		case strings.ToLower(string(imap.FlagDraft)):
			row.IsDraft = true
		}
	}
	if env := buf.Envelope; env != nil {
		row.Subject = imapengine.DecodeRFC2047Header(env.Subject)
		row.MessageID = imapengine.NormalizeMessageID(env.MessageID)
		row.InReplyTo = strings.Join(env.InReplyTo, " ")
		for _, a := range env.From {
			if !a.IsGroupStart() && !a.IsGroupEnd() {
				row.FromName, row.FromAddress = imapengine.DecodeRFC2047Header(a.Name), a.Addr()
				break
			}
		}
		row.ToJSON, row.CcJSON = remoteAddrJSON(env.To), remoteAddrJSON(env.Cc)
		row.BccJSON, row.ReplyToJSON = remoteAddrJSON(env.Bcc), remoteAddrJSON(env.ReplyTo)
		if !env.Date.IsZero() {
			row.SentAt, hasEnvDate = env.Date.UnixMilli(), true
			if !hasInternal {
				row.ReceivedAt = row.SentAt
			}
		}
	}
	if !hasInternal && !hasEnvDate {
		row.ReceivedAt = time.Now().UnixMilli()
	}
	if !hasEnvDate {
		row.SentAt = row.ReceivedAt
	}
	for _, sec := range buf.BodySection {
		if sec.Section != nil && sec.Section.Specifier == imap.PartSpecifierHeader {
			applyRemoteHeaderFields(&row, sec.Bytes)
		}
	}
	return row
}
func applyRemoteHeaderFields(row *repository.MessageHeader, raw []byte) {
	for _, line := range strings.Split(string(raw), "\n") {
		line = strings.TrimRight(line, "\r")
		if colon := strings.IndexByte(line, ':'); colon > 0 {
			switch k, v := strings.ToLower(strings.TrimSpace(line[:colon])), strings.TrimSpace(line[colon+1:]); k {
			case "message-id":
				if row.MessageID == "" {
					row.MessageID = imapengine.NormalizeMessageID(v)
				}
			case "in-reply-to":
				if row.InReplyTo == "" {
					row.InReplyTo = v
				}
			case "references":
				row.ReferencesHeader = v
			case "x-gm-msgid":
				row.XGMMsgID = v
			case "x-gm-thrid":
				row.XGMThrid = v
			}
		}
	}
}
func remoteAddrJSON(addrs []imap.Address) string {
	type item struct {
		Name    string `json:"name"`
		Address string `json:"address"`
	}
	out := make([]item, 0, len(addrs))
	for _, a := range addrs {
		if !a.IsGroupStart() && !a.IsGroupEnd() {
			out = append(out, item{Name: imapengine.DecodeRFC2047Header(a.Name), Address: a.Addr()})
		}
	}
	raw, _ := json.Marshal(out)
	return string(raw)
}
type remoteThreadRepo struct{ repo *repository.Repository }
func (r remoteThreadRepo) ListThreadCandidates(ctx context.Context, userID, accountID string, limit int) ([]imapengine.ThreadCandidate, error) {
	rows, err := r.repo.ListThreadCandidates(ctx, userID, accountID, limit)
	return convertThreadCandidates(rows), err
}
func (r remoteThreadRepo) ListThreadCandidatesByMessageIDs(ctx context.Context, userID string, ids []string) ([]imapengine.ThreadCandidate, error) {
	rows, err := r.repo.ListThreadCandidatesByMessageIDs(ctx, userID, ids)
	return convertThreadCandidates(rows), err
}
func convertThreadCandidates(rows []repository.ThreadCandidate) []imapengine.ThreadCandidate {
	out := make([]imapengine.ThreadCandidate, 0, len(rows))
	for _, r := range rows {
		out = append(out, imapengine.ThreadCandidate{
			MessageID: r.MessageID, XGMThrid: r.XGMThrid, ThreadID: r.ThreadID,
			InReplyTo: r.InReplyTo, ReferencesHeader: r.ReferencesHeader,
			Subject: r.Subject, ReceivedAt: r.ReceivedAt,
		})
	}
	return out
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
