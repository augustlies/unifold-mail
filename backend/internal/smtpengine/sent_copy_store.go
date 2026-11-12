package smtpengine

import (
	"context"
	"fmt"

	"github.com/emersion/go-imap/v2"
	"github.com/emersion/go-imap/v2/imapclient"

	"github.com/unifold-project/unifold/backend/internal/db/repository"
	"github.com/unifold-project/unifold/backend/internal/imapengine"
)

type WorkerAppender struct {
	Managers map[string]imapengine.BodyFetcher
}

// AppendToMailbox uploads the message over the account's worker connection and
// returns the UID the server reported through APPENDUID (0 when it reported
// none).
func (w *WorkerAppender) AppendToMailbox(ctx context.Context, _, accountID, mailbox string, flags []string, raw []byte) (int64, error) {
	fetcher := w.Managers[accountID]
	if fetcher == nil {
		return 0, fmt.Errorf("smtpengine: no worker manager for account %s", accountID)
	}
	imapFlags := make([]imap.Flag, 0, len(flags))
	for _, f := range flags {
		imapFlags = append(imapFlags, imap.Flag(f))
	}
	var uid int64
	err := fetcher.WithWorker(ctx, func(client *imapclient.Client) error {
		cmd := client.Append(mailbox, int64(len(raw)), &imap.AppendOptions{Flags: imapFlags})
		if _, err := cmd.Write(raw); err != nil {
			_ = cmd.Close()
			return err
		}
		if err := cmd.Close(); err != nil {
			return err
		}
		data, err := cmd.Wait()
		if err == nil && data != nil && data.UID > 0 {
			uid = int64(data.UID)
		}
		return err
	})
	return uid, err
}

type RepoSentStore struct {
	Repo     SentCopyRepository
	Appender SentAppender
}

// StoreSentCopy stores the local copy of a sent message. remoteUID is the UID
// the IMAP APPEND returned; 0 means the server reported none, so the local
// cursor is used as a best guess.
func (s *RepoSentStore) StoreSentCopy(ctx context.Context, userID string, account *repository.Account, folder *repository.Folder, rawRFC822 []byte, remoteUID int64) error {
	hdr, plain, html := parseSentRFC822(account, folder, rawRFC822)
	if remoteUID > 0 {
		hdr.RemoteUID = remoteUID
	}
	if sr, ok := s.Repo.(sentSyncStateStore); ok {
		hdr.ThreadID, _ = imapengine.ResolveThreadID(ctx, sentThreadAdapter{sr}, userID, account.ID, &imapengine.MessageHeader{
			MessageID: hdr.MessageID, InReplyTo: hdr.InReplyTo,
			ReferencesHeader: hdr.ReferencesHeader, Subject: hdr.Subject, ReceivedAt: hdr.ReceivedAt,
		})
	}
	if hdr.ThreadID == "" {
		hdr.ThreadID, _ = imapengine.NewThreadID()
	}
	stored, err := s.Repo.InsertMessage(ctx, userID, hdr)
	if err != nil {
		return err
	}
	if err := s.Repo.SaveMessageBody(ctx, userID, stored.ID, plain, html); err != nil {
		return err
	}
	if sr, ok := s.Repo.(sentSyncStateStore); ok {
		nextUID := folder.UIDNext
		if (folder.UIDNext > 0 || hdr.RemoteUID < 1_000_000_000) && hdr.RemoteUID >= nextUID {
			nextUID = hdr.RemoteUID + 1
		}
		_ = sr.UpdateFolderSyncState(ctx, userID, folder.ID, folder.UIDValidity, nextUID, folder.HighestModSeq)
	}
	return nil
}

type sentThreadAdapter struct{ repo sentSyncStateStore }

func (a sentThreadAdapter) ListThreadCandidates(ctx context.Context, userID, accountID string, limit int) ([]imapengine.ThreadCandidate, error) {
	rows, err := a.repo.ListThreadCandidates(ctx, userID, accountID, limit)
	return convertThreadCandidates(rows), err
}
func (a sentThreadAdapter) ListThreadCandidatesByMessageIDs(ctx context.Context, userID string, ids []string) ([]imapengine.ThreadCandidate, error) {
	rows, err := a.repo.ListThreadCandidatesByMessageIDs(ctx, userID, ids)
	return convertThreadCandidates(rows), err
}
func convertThreadCandidates(rows []repository.ThreadCandidate) []imapengine.ThreadCandidate {
	out := make([]imapengine.ThreadCandidate, 0, len(rows))
	for _, r := range rows {
		out = append(out, imapengine.ThreadCandidate{
			MessageID: r.MessageID, XGMThrid: r.XGMThrid, ThreadID: r.ThreadID,
			InReplyTo: r.InReplyTo, ReferencesHeader: r.ReferencesHeader, Subject: r.Subject, ReceivedAt: r.ReceivedAt,
		})
	}
	return out
}
