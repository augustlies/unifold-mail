package search

import (
	"context"
	"encoding/json"
	"strings"
	"time"

	"github.com/emersion/go-imap/v2"
	"github.com/emersion/go-imap/v2/imapclient"

	"github.com/unifold-project/unifold/backend/internal/db/repository"
	"github.com/unifold-project/unifold/backend/internal/imapengine"
)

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
