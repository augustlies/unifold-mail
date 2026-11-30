package imapengine

import (
	"context"
	"errors"
	"fmt"

	"github.com/emersion/go-imap/v2"
	"github.com/emersion/go-imap/v2/imapclient"

	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

// storeMessage turns one FETCH result into a messages row plus its attachment
// metadata. The thread id is resolved before the insert, so the row is stored
// with its final conversation. The boolean reports whether the row was stored.
func (w *SyncWorker) storeMessage(ctx context.Context, userID string, folder *repository.Folder, buf *imapclient.FetchMessageBuffer) (bool, error) {
	header := w.messageHeader(buf)
	threadID, err := ResolveThreadID(ctx, syncThreadRepo{
		repo: w.repo, excludeFolderID: w.rebuildFolderID,
		staged: w.rebuildCandidates,
	}, userID, w.account.ID, &header.MessageHeader)
	if err != nil {
		return false, err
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
	attachmentRows := attachmentRecords(attachments)
	if w.rebuildID != "" {
		rebuilder, ok := w.repo.(FolderMessageRebuildRepository)
		if !ok {
			return false, fmt.Errorf("imapengine: repository cannot stage folder rebuilds")
		}
		_, err := rebuilder.InsertFolderMessageRebuildMessage(ctx, userID,
			w.rebuildID, row, attachmentRows)
		if err == nil {
			w.rebuildCandidates = append(w.rebuildCandidates, ThreadCandidate{
				MessageID: row.MessageID, XGMThrid: row.XGMThrid, ThreadID: row.ThreadID,
				InReplyTo: row.InReplyTo, ReferencesHeader: row.ReferencesHeader,
				Subject: row.Subject, ReceivedAt: row.ReceivedAt,
			})
		}
		return err == nil, err
	}
	stored, err := w.repo.InsertMessage(ctx, userID, row)
	if err != nil {
		return false, err
	}
	if err := w.repo.ReplaceMessageAttachments(ctx, userID, stored.ID, attachmentRows); err != nil {
		return true, err
	}
	w.applySenderRule(ctx, userID, folder, stored)
	return true, nil
}

// attachSnippets fills the plain-text preview of every fetched message. The
// fetch is best effort: a failure leaves the snippet empty instead of failing
// the sync, because the preview is a convenience, not the message. A message
// without a text/plain part is previewed from its HTML part.
func (w *SyncWorker) attachSnippets(client *imapclient.Client, buffers []*imapclient.FetchMessageBuffer) {
	parts := make(map[imap.UID]BodyPart, len(buffers))
	uids := make([]imap.UID, 0, len(buffers))
	for _, buf := range buffers {
		if buf == nil || buf.UID == 0 {
			continue
		}
		part, ok := snippetPart(buf.BodyStructure)
		if !ok {
			continue
		}
		parts[buf.UID] = part
		uids = append(uids, buf.UID)
	}
	if len(uids) == 0 {
		return
	}
	// One FETCH carries one section list for every UID in it, so the UIDs are
	// grouped by the part path their own BODYSTRUCTURE selected: a batch that
	// mixed a text/plain letter with a multipart/alternative one would
	// otherwise answer both with the same section.
	groups := make(map[string][]imap.UID, 2)
	paths := make([]string, 0, 2)
	for _, uid := range uids {
		path := joinPartPath(partPath(parts[uid].PartID))
		if _, ok := groups[path]; !ok {
			paths = append(paths, path)
		}
		groups[path] = append(groups[path], uid)
	}
	ctx, cancel := context.WithTimeout(context.Background(), SnippetFetchTimeout)
	defer cancel()
	unhook := closeOnCancel(ctx, client)
	defer unhook()

	byUID := make(map[imap.UID][]byte, len(uids))
	sections := make(map[imap.UID]int, len(uids))
	for _, path := range paths {
		section := &imap.FetchItemBodySection{
			Part:    partPath(parts[groups[path][0]].PartID),
			Partial: &imap.SectionPartial{Offset: 0, Size: SnippetPartBytes},
			Peek:    true,
		}
		fetched, err := client.Fetch(imap.UIDSetNum(groups[path]...),
			&imap.FetchOptions{UID: true, BodySection: []*imap.FetchItemBodySection{section}}).Collect()
		if err != nil {
			continue
		}
		for _, buf := range fetched {
			if buf == nil || len(buf.BodySection) == 0 {
				continue
			}
			byUID[buf.UID] = buf.BodySection[0].Bytes
		}
	}
	for _, buf := range buffers {
		raw, ok := byUID[buf.UID]
		if !ok {
			continue
		}
		part := parts[buf.UID]
		sections[buf.UID] = len(buf.BodySection)
		buf.BodySection = append(buf.BodySection, imapclient.FetchBodySectionBuffer{
			Section: &imap.FetchItemBodySection{Part: partPath(part.PartID), Peek: true},
			Bytes:   decodeBodySection(part, raw, SnippetPartBytes),
		})
	}
	attachHTMLSnippets(client, buffers, parts, sections)
}

// snippetHTMLFallbackBytes is how much of the HTML part the second preview
// round reads. Marketing mail often spends its first kilobytes on <style>, and
// its text/plain part is sometimes nothing but CSS.
const snippetHTMLFallbackBytes = 64 << 10

// attachHTMLSnippets is the second preview round: a message whose first-round
// section gives no preview (a text/plain part that is all CSS, or an HTML part
// still inside <style> after SnippetPartBytes) and that has a text/html part
// gets the first snippetHTMLFallbackBytes of that part (BODY.PEEK, so \Seen is
// untouched), which replaces its preview section. Best effort like round one.
func attachHTMLSnippets(client *imapclient.Client, buffers []*imapclient.FetchMessageBuffer, parts map[imap.UID]BodyPart, sections map[imap.UID]int) {
	htmlParts := make(map[imap.UID]BodyPart)
	groups := make(map[string][]imap.UID, 2)
	paths := make([]string, 0, 2)
	for _, buf := range buffers {
		idx, ok := sections[buf.UID]
		if !ok {
			continue
		}
		raw := string(buf.BodySection[idx].Bytes)
		if parts[buf.UID].ContentType == "text/html" {
			raw = ExtractSnippet("", raw)
		} else {
			raw = ExtractSnippet(raw, "")
		}
		html, ok := htmlBodyPart(buf.BodyStructure)
		if raw != "" || !ok {
			continue
		}
		htmlParts[buf.UID] = html
		path := joinPartPath(partPath(html.PartID))
		if _, ok := groups[path]; !ok {
			paths = append(paths, path)
		}
		groups[path] = append(groups[path], buf.UID)
	}
	if len(paths) == 0 {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), SnippetFetchTimeout)
	defer cancel()
	unhook := closeOnCancel(ctx, client)
	defer unhook()
	byUID := make(map[imap.UID][]byte, len(htmlParts))
	for _, path := range paths {
		section := &imap.FetchItemBodySection{
			Part:    partPath(htmlParts[groups[path][0]].PartID),
			Partial: &imap.SectionPartial{Offset: 0, Size: snippetHTMLFallbackBytes},
			Peek:    true,
		}
		fetched, err := client.Fetch(imap.UIDSetNum(groups[path]...),
			&imap.FetchOptions{UID: true, BodySection: []*imap.FetchItemBodySection{section}}).Collect()
		if err != nil {
			continue
		}
		for _, f := range fetched {
			if f != nil && len(f.BodySection) > 0 {
				byUID[f.UID] = f.BodySection[0].Bytes
			}
		}
	}
	for _, buf := range buffers {
		raw, ok := byUID[buf.UID]
		if !ok {
			continue
		}
		html := htmlParts[buf.UID]
		buf.BodySection[sections[buf.UID]] = imapclient.FetchBodySectionBuffer{
			Section: &imap.FetchItemBodySection{Part: partPath(html.PartID), Peek: true},
			Bytes:   decodeBodySection(html, raw, snippetHTMLFallbackBytes),
		}
	}
}

// syncThreadRepo adapts the sync repository to ThreadRepository. The engine
// keeps its own candidate struct so it does not depend on the database package,
// so the adapter copies the fields the resolver reads.
type syncThreadRepo struct {
	repo            SyncRepository
	excludeFolderID string
	staged          []ThreadCandidate
}

type folderExcludedThreadRepository interface {
	ListThreadCandidatesExcludingFolder(ctx context.Context, userID, accountID, folderID string, limit int) ([]repository.ThreadCandidate, error)
	ListThreadCandidatesByMessageIDsExcludingFolder(ctx context.Context, userID string,
		ids []string, folderID string) ([]repository.ThreadCandidate, error)
}

// ErrSyncUnsupported marks a folder the server refuses to select.
var ErrSyncUnsupported = errors.New("imapengine: folder cannot be selected")

// MovedPlaceholderSettler is the optional SyncRepository extension that
// resolves messages moved into a folder without a COPYUID
// (repository.SettleMovedPlaceholders).
type MovedPlaceholderSettler interface {
	SettleMovedPlaceholders(ctx context.Context, userID, folderID string, minArrivalUID int64) error
}

// settleMovedPlaceholders runs after the new arrivals of folder (UID >=
// minArrivalUID) are stored, so a moved message is never kept twice.
func (w *SyncWorker) settleMovedPlaceholders(ctx context.Context, userID string, folder *repository.Folder, minArrivalUID int64) error {
	settler, ok := w.repo.(MovedPlaceholderSettler)
	if !ok {
		return nil
	}
	return settler.SettleMovedPlaceholders(ctx, userID, folder.ID, minArrivalUID)
}
