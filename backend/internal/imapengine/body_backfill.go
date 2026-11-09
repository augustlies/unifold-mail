package imapengine

import (
	"context"
	"encoding/json"
	"fmt"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/emersion/go-imap/v2"
	"github.com/emersion/go-imap/v2/imapclient"

	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

// Background body backfill policy (docs/BLUEPRINT.md §2.3): the first sync only
// stores envelopes and a preview, this pass fills the newest bodies.
const (
	// BackfillWindow is how far back the backfill looks.
	BackfillWindow = 7 * 24 * time.Hour
	// BackfillRate caps the bodies fetched per second so the backfill never
	// saturates the single vCPU of the target machine.
	BackfillRate = 2
	// BackfillBatch is how many messages one pass considers.
	BackfillBatch = 20
	// BackfillBodyLimit truncates one fetched body at 2MB.
	BackfillBodyLimit = 2 << 20
)

// attachmentRecords converts parsed MIME metadata into repository rows.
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

// attachmentNames joins the attachment filenames into the space-separated
// redundancy stored in messages.attachment_names.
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

// sortUIDs orders a UID list ascending so the oldest message is stored first.
func sortUIDs(uids []imap.UID) {
	sort.Slice(uids, func(i, j int) bool { return uids[i] < uids[j] })
}

// parseHeaderFields splits a fetched header block into lower-cased field names
// and their unfolded values; continuation lines are joined with a space.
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
	rows, err := a.repo.ListThreadCandidates(ctx, userID, accountID, limit)
	return toSyncCandidates(rows), err
}
func (a syncThreadRepo) ListThreadCandidatesByMessageIDs(ctx context.Context, userID string, ids []string) ([]ThreadCandidate, error) {
	rows, err := a.repo.ListThreadCandidatesByMessageIDs(ctx, userID, ids)
	return toSyncCandidates(rows), err
}

// firstAddress returns the display name and address of the first envelope
// address, skipping the group markers.
func firstAddress(addrs []imap.Address) (name, address string) {
	for i := range addrs {
		if addrs[i].IsGroupStart() || addrs[i].IsGroupEnd() {
			continue
		}
		return addrs[i].Name, addrs[i].Addr()
	}
	return "", ""
}

// plainTextPart returns the text/plain part the 150-character preview uses.
func plainTextPart(bs imap.BodyStructure) (BodyPart, bool) {
	for _, part := range ParseBodyParts(bs) {
		if part.ContentType == "text/plain" {
			return part, true
		}
	}
	return BodyPart{}, false
}

// messageHeader maps the FETCH envelope onto a fetchedHeader; the fetched
// headers are the fallback for servers that omit them from the envelope.
func (w *SyncWorker) messageHeader(buf *imapclient.FetchMessageBuffer) fetchedHeader {
	header := fetchedHeader{MessageHeader: MessageHeader{ReceivedAt: buf.InternalDate.UnixMilli()}}
	if header.ReceivedAt <= 0 {
		header.ReceivedAt = w.now().UnixMilli()
	}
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
			header.ReceivedAt = env.Date.UnixMilli()
		}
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
	}
	for _, section := range buf.BodySection {
		if section.Section == nil || len(section.Section.Part) == 0 {
			continue
		}
		header.Snippet = ExtractSnippet(string(section.Bytes), "")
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

// fetchTextParts fetches the plain-text and HTML parts of one message and
// transcodes them to UTF-8, capped at BackfillBodyLimit.
func (w *SyncWorker) fetchTextParts(client *imapclient.Client, uid imap.UID, bs imap.BodyStructure) (plain, html string, err error) {
	parts := ParseBodyParts(bs)
	if len(parts) == 0 {
		return "", "", nil
	}
	sections := make([]*imap.FetchItemBodySection, 0, len(parts))
	for _, part := range parts {
		sections = append(sections, &imap.FetchItemBodySection{
			Part:    partPath(part.PartID),
			Partial: &imap.SectionPartial{Offset: 0, Size: BackfillBodyLimit},
			Peek:    true,
		})
	}
	buffers, err := client.Fetch(imap.UIDSetNum(uid),
		&imap.FetchOptions{UID: true, BodySection: sections}).Collect()
	if err != nil {
		return "", "", fmt.Errorf("imapengine: fetch body: %w", err)
	}
	if len(buffers) == 0 || buffers[0] == nil {
		return "", "", fmt.Errorf("imapengine: message %d is gone", uid)
	}
	byPart := make(map[string]BodyPart, len(parts))
	for _, part := range parts {
		byPart[part.PartID] = part
	}
	for _, section := range buffers[0].BodySection {
		if section.Section == nil {
			continue
		}
		part, ok := byPart[joinPartPath(section.Section.Part)]
		if !ok {
			continue
		}
		text := string(decodeCharset(part.Charset, section.Bytes))
		if part.ContentType == "text/html" {
			html = text
			continue
		}
		plain = text
	}
	return plain, html, nil
}

// sleepContext waits for d and reports false when ctx was cancelled first.
func sleepContext(ctx context.Context, d time.Duration) bool {
	if d <= 0 {
		return ctx.Err() == nil
	}
	timer := time.NewTimer(d)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return false
	case <-timer.C:
		return true
	}
}

// BackfillRecentBodies fetches the missing bodies of the mail received in the
// last seven days and stores them compressed in message_bodies, at most
// BackfillRate messages per second. A body that cannot be fetched is skipped,
// not fatal: the next pass retries it.
func (w *SyncWorker) BackfillRecentBodies(ctx context.Context, userID, accountID string) error {
	if err := w.validate(userID, accountID); err != nil {
		return err
	}
	since := w.now().Add(-BackfillWindow).UnixMilli()
	pending, err := w.repo.ListRecentUnfetchedMessages(ctx, userID, accountID, since, BackfillBatch)
	if err != nil {
		return err
	}
	if len(pending) == 0 {
		return nil
	}
	folders, err := w.repo.ListFoldersByAccount(ctx, userID, accountID)
	if err != nil {
		return err
	}
	byID := make(map[string]repository.Folder, len(folders))
	for _, folder := range folders {
		byID[folder.ID] = folder
	}
	interval := time.Second / BackfillRate
	for i := range pending {
		if err := ctx.Err(); err != nil {
			return err
		}
		folder, ok := byID[pending[i].FolderID]
		if !ok {
			continue
		}
		if err := w.backfillOne(ctx, userID, &folder, &pending[i]); err != nil {
			if ctx.Err() != nil {
				return ctx.Err()
			}
			continue
		}
		if i+1 < len(pending) && !sleepContext(ctx, interval) {
			return ctx.Err()
		}
	}
	return nil
}

// backfillOne fetches and stores the body of one message: the folder is selected
// on the worker connection, the text parts are transcoded and handed to
// SaveMessageBody, which also indexes messages_fts.
func (w *SyncWorker) backfillOne(ctx context.Context, userID string, folder *repository.Folder, msg *repository.MessageHeader) error {
	return w.manager.WithWorker(ctx, func(client *imapclient.Client) error {
		if _, err := client.Select(folder.RemoteName, nil).Wait(); err != nil {
			return fmt.Errorf("imapengine: select %s: %w", folder.RemoteName, err)
		}
		uids := imap.UIDSetNum(imap.UID(msg.RemoteUID))
		options := &imap.FetchOptions{
			UID:           true,
			BodyStructure: &imap.FetchItemBodyStructure{Extended: true},
		}
		buffers, err := client.Fetch(uids, options).Collect()
		if err != nil {
			return fmt.Errorf("imapengine: fetch body structure: %w", err)
		}
		if len(buffers) == 0 || buffers[0] == nil {
			return fmt.Errorf("imapengine: message %d is gone", msg.RemoteUID)
		}
		plain, html, err := w.fetchTextParts(client, imap.UID(msg.RemoteUID), buffers[0].BodyStructure)
		if err != nil {
			return err
		}
		return w.repo.SaveMessageBody(ctx, userID, msg.ID, plain, html)
	})
}
