package smtpengine

import (
	"context"
	"fmt"
	"sync"

	"github.com/emersion/go-imap/v2"
	"github.com/emersion/go-imap/v2/imapclient"

	"github.com/unifold-project/unifold/backend/internal/db/repository"
	"github.com/unifold-project/unifold/backend/internal/imapengine"
)

type WorkerAppender struct {
	Managers    map[string]imapengine.BodyFetcher
	mu          sync.Mutex
	appendedUID map[string]int64
}

func (w *WorkerAppender) AppendToMailbox(ctx context.Context, _, accountID, mailbox string, flags []string, raw []byte) error {
	fetcher := w.Managers[accountID]
	if fetcher == nil {
		return fmt.Errorf("smtpengine: no worker manager for account %s", accountID)
	}
	imapFlags := make([]imap.Flag, 0, len(flags))
	for _, f := range flags {
		imapFlags = append(imapFlags, imap.Flag(f))
	}
	return fetcher.WithWorker(ctx, func(client *imapclient.Client) error {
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
			w.mu.Lock()
			if w.appendedUID == nil {
				w.appendedUID = make(map[string]int64)
			}
			w.appendedUID[accountID] = int64(data.UID)
			w.mu.Unlock()
		}
		return err
	})
}

type RepoSentStore struct {
	Repo     SentCopyRepository
	Appender SentAppender
}

func (s *RepoSentStore) StoreSentCopy(ctx context.Context, userID string, account *repository.Account, folder *repository.Folder, rawRFC822 []byte) error {
	hdr, plain, html := parseSentRFC822(account, folder, rawRFC822)
	if wa, ok := s.Appender.(*WorkerAppender); ok {
		wa.mu.Lock()
		if uid := wa.appendedUID[account.ID]; uid > 0 {
			hdr.RemoteUID = uid
			delete(wa.appendedUID, account.ID)
		}
		wa.mu.Unlock()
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
