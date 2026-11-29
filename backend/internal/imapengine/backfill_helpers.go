package imapengine

import (
	"context"
	"encoding/json"
	"sort"
	"strconv"
	"strings"

	"github.com/emersion/go-imap/v2"
	"github.com/emersion/go-imap/v2/imapclient"

	"github.com/unifold-project/unifold/backend/internal/db/repository"
	"github.com/unifold-project/unifold/backend/internal/sanitizer"
)

func attachmentRecords(items []AttachmentMeta) []repository.AttachmentRecord {
	records := make([]repository.AttachmentRecord, 0, len(items))
	for _, item := range items {
		records = append(records, repository.AttachmentRecord{
			PartID: item.PartID, Filename: item.Filename,
			ContentType: item.ContentType, Encoding: item.Encoding,
			SizeBytes: item.SizeBytes, ContentID: item.ContentID,
			IsInline: item.IsInline,
		})
	}
	return records
}

func attachmentNames(items []AttachmentMeta) string {
	names := make([]string, 0, len(items))
	for _, item := range items {
		if name := strings.TrimSpace(item.Filename); name != "" {
			names = append(names, name)
		}
	}
	return strings.Join(names, " ")
}
func toSyncCandidates(rows []repository.ThreadCandidate) []ThreadCandidate {
	out := make([]ThreadCandidate, 0, len(rows))
	for _, row := range rows {
		out = append(out, ThreadCandidate{
			MessageID: row.MessageID, XGMThrid: row.XGMThrid, ThreadID: row.ThreadID,
			InReplyTo: row.InReplyTo, ReferencesHeader: row.ReferencesHeader,
			Subject: row.Subject, ReceivedAt: row.ReceivedAt,
		})
	}
	return out
}

func sortUIDs(uids []imap.UID) {
	sort.Slice(uids, func(i, j int) bool { return uids[i] < uids[j] })
}

func parseHeaderFields(raw []byte) map[string]string {
	fields := make(map[string]string, 4)
	key := ""
	for _, line := range strings.Split(string(raw), "\n") {
		line = strings.TrimRight(line, "\r")
		if line == "" {
			continue
		}
		if line[0] == ' ' || line[0] == '\t' {
			if key != "" {
				fields[key] = strings.TrimSpace(fields[key] + " " + strings.TrimSpace(line))
			}
			continue
		}
		colon := strings.IndexByte(line, ':')
		if colon <= 0 {
			continue
		}
		key = strings.ToLower(strings.TrimSpace(line[:colon]))
		fields[key] = strings.TrimSpace(line[colon+1:])
	}
	return fields
}
func (a syncThreadRepo) ListThreadCandidates(ctx context.Context, userID, accountID string, limit int) ([]ThreadCandidate, error) {
	var rows []repository.ThreadCandidate
	var err error
	if a.excludeFolderID != "" {
		if repo, ok := a.repo.(folderExcludedThreadRepository); ok {
			rows, err = repo.ListThreadCandidatesExcludingFolder(ctx, userID, accountID, a.excludeFolderID, limit)
		} else {
			rows, err = a.repo.ListThreadCandidates(ctx, userID, accountID, limit)
		}
	} else {
		rows, err = a.repo.ListThreadCandidates(ctx, userID, accountID, limit)
	}
	candidates := toSyncCandidates(rows)
	if err == nil {
		candidates = append(candidates, a.staged...)
	}
	return candidates, err
}
func (a syncThreadRepo) ListThreadCandidatesByMessageIDs(ctx context.Context, userID string, ids []string) ([]ThreadCandidate, error) {
	var rows []repository.ThreadCandidate
	var err error
	if a.excludeFolderID != "" {
		if repo, ok := a.repo.(folderExcludedThreadRepository); ok {
			rows, err = repo.ListThreadCandidatesByMessageIDsExcludingFolder(ctx, userID, ids, a.excludeFolderID)
		} else {
			rows, err = a.repo.ListThreadCandidatesByMessageIDs(ctx, userID, ids)
		}
	} else {
		rows, err = a.repo.ListThreadCandidatesByMessageIDs(ctx, userID, ids)
	}
	candidates := toSyncCandidates(rows)
	if err == nil && len(a.staged) > 0 {
		wanted := make(map[string]struct{}, len(ids))
		for _, id := range ids {
			wanted[strings.TrimSpace(id)] = struct{}{}
		}
		for _, candidate := range a.staged {
			if _, ok := wanted[strings.TrimSpace(candidate.MessageID)]; ok {
				candidates = append(candidates, candidate)
			}
		}
	}
	return candidates, err
}

func firstAddress(addrs []imap.Address) (name, address string) {
	for i := range addrs {
		if addrs[i].IsGroupStart() || addrs[i].IsGroupEnd() {
			continue
		}
		return addrs[i].Name, addrs[i].Addr()
	}
	return "", ""
}

func plainTextPart(bs imap.BodyStructure) (BodyPart, bool) {
	for _, part := range ParseBodyParts(bs) {
		if part.ContentType == "text/plain" {
			return part, true
		}
	}
	return BodyPart{}, false
}

// htmlBodyPart is the first text/html part of a message.
func htmlBodyPart(bs imap.BodyStructure) (BodyPart, bool) {
	for _, part := range ParseBodyParts(bs) {
		if part.ContentType == "text/html" {
			return part, true
		}
	}
	return BodyPart{}, false
}

// sectionContentType is the content type of the part a preview section was
// fetched from: the part whose path matches, else the snippetPart choice.
func sectionContentType(bs imap.BodyStructure, path []int) string {
	want := joinPartPath(path)
	for _, part := range ParseBodyParts(bs) {
		if joinPartPath(partPath(part.PartID)) == want {
			return part.ContentType
		}
	}
	if part, ok := snippetPart(bs); ok {
		return part.ContentType
	}
	return ""
}

// snippetPart is the part the list preview is cut from: the text/plain part, or
// the text/html part of a message that has no plain-text alternative.
func snippetPart(bs imap.BodyStructure) (BodyPart, bool) {
	if part, ok := plainTextPart(bs); ok {
		return part, true
	}
	for _, part := range ParseBodyParts(bs) {
		if part.ContentType == "text/html" {
			return part, true
		}
	}
	return BodyPart{}, false
}

// appendBodyPart joins one fetched body part onto the parts of the same type
// that came before it. A mailing list or a corporate gateway appends its own
// text/plain or text/html footer as a second part, so the last part must not
// replace the main body.
func appendBodyPart(body, text string) string {
	if strings.TrimSpace(body) == "" {
		return text
	}
	if strings.TrimSpace(text) == "" {
		return body
	}
	return body + "\n\n" + text
}

// derivePlainText fills the plain-text body of a message that only carries HTML.
// message_bodies, messages_fts and the 1-2 character scan all read the plain
// text, so an HTML-only message would otherwise be invisible to search and have
// no preview. The HTML is sanitized first, so scripts, styles and hidden nodes
// never reach the index.
func derivePlainText(plain, html string) string {
	if strings.TrimSpace(plain) != "" || strings.TrimSpace(html) == "" {
		return plain
	}
	text, _ := sanitizer.SanitizeHTMLToText(html)
	return text
}

// messageHeader maps the FETCH envelope onto a fetchedHeader; ReceivedAt uses
// INTERNALDATE while SentAt uses Envelope.Date.
func (w *SyncWorker) messageHeader(buf *imapclient.FetchMessageBuffer) fetchedHeader {
	var header fetchedHeader
	hasInternalDate := !buf.InternalDate.IsZero()
	if hasInternalDate {
		header.ReceivedAt = buf.InternalDate.UnixMilli()
	}
	hasEnvDate := false
	if env := buf.Envelope; env != nil {
		header.Subject = env.Subject
		header.MessageID = NormalizeMessageID(env.MessageID)
		header.InReplyTo = strings.Join(env.InReplyTo, " ")
		header.FromName, header.FromAddress = firstAddress(env.From)
		header.ToJSON = addressJSON(env.To)
		header.CcJSON = addressJSON(env.Cc)
		header.BccJSON = addressJSON(env.Bcc)
		header.ReplyToJSON = addressJSON(env.ReplyTo)
		if !env.Date.IsZero() {
			header.SentAt = env.Date.UnixMilli()
			hasEnvDate = true
			if !hasInternalDate {
				header.ReceivedAt = header.SentAt
			}
		}
	}
	if !hasInternalDate && !hasEnvDate {
		header.ReceivedAt = w.now().UnixMilli()
	}
	if !hasEnvDate {
		header.SentAt = header.ReceivedAt
	}
	for _, section := range buf.BodySection {
		if section.Section == nil || section.Section.Specifier != imap.PartSpecifierHeader {
			continue
		}
		fields := parseHeaderFields(section.Bytes)
		if header.MessageID == "" {
			header.MessageID = NormalizeMessageID(fields["message-id"])
		}
		if header.InReplyTo == "" {
			header.InReplyTo = strings.TrimSpace(fields["in-reply-to"])
		}
		header.ReferencesHeader = strings.TrimSpace(fields["references"])
		header.XGMMsgID = strings.TrimSpace(fields["x-gm-msgid"])
		header.XGMThrid = strings.TrimSpace(fields["x-gm-thrid"])
	}
	for _, section := range buf.BodySection {
		if section.Section == nil || len(section.Section.Part) == 0 {
			continue
		}
		// The preview is cut from the part the section was fetched from: the
		// plain-text part, or the HTML part (of an HTML-only message, or the
		// second round of attachSnippets), which ExtractSnippet strips to text.
		if sectionContentType(buf.BodyStructure, section.Section.Part) == "text/html" {
			header.Snippet = ExtractSnippet("", string(section.Bytes))
		} else {
			header.Snippet = ExtractSnippet(string(section.Bytes), "")
		}
		break
	}
	return header
}

// addressJSON renders envelope addresses as the JSON array stored in messages.
func addressJSON(addrs []imap.Address) string {
	type entry struct {
		Name    string `json:"name"`
		Address string `json:"address"`
	}
	list := make([]entry, 0, len(addrs))
	for i := range addrs {
		if addrs[i].IsGroupStart() || addrs[i].IsGroupEnd() {
			continue
		}
		list = append(list, entry{Name: addrs[i].Name, Address: addrs[i].Addr()})
	}
	raw, err := json.Marshal(list)
	if err != nil {
		return "[]"
	}
	return string(raw)
}

// partPath converts an IMAP part path ("1.2") back into the []int the client
// needs for a BODY.PEEK[<part>] fetch.
func partPath(partID string) []int {
	segments := strings.Split(strings.TrimSpace(partID), ".")
	path := make([]int, 0, len(segments))
	for _, segment := range segments {
		num, err := strconv.Atoi(strings.TrimSpace(segment))
		if err != nil || num <= 0 {
			return nil
		}
		path = append(path, num)
	}
	return path
}

// hasFlag reports whether the FETCH flag list contains want.
func hasFlag(flags []imap.Flag, want imap.Flag) bool {
	for _, flag := range flags {
		if strings.EqualFold(string(flag), string(want)) {
			return true
		}
	}
	return false
}
