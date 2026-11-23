package smtpengine

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"sync/atomic"
	"time"

	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

var (
	ErrSentFolderMissing = errors.New("smtpengine: account has no sent folder")
	localSentUIDSeq      atomic.Int64
	autoSaveProviders    = map[string]bool{"gmail": true, "qq": true, "outlook": true}
	autoSaveHosts        = []string{"gmail.com", "qq.com", "outlook.com", "office365.com"}
)

const SentCopyDelay = 2 * time.Second

func ShouldSkipImapAppend(providerCode, smtpHost string) bool {
	p := strings.ToLower(strings.TrimSpace(providerCode))
	host := strings.ToLower(strings.TrimSpace(smtpHost))
	if p == "tencent_exmail" || strings.Contains(host, "exmail") {
		return false
	}
	if autoSaveProviders[p] {
		return true
	}
	for _, suffix := range autoSaveHosts {
		if host == suffix || strings.HasSuffix(host, "."+suffix) {
			return true
		}
	}
	return false
}

type SentFolderStore interface {
	ListFoldersByAccount(ctx context.Context, userID, accountID string) ([]repository.Folder, error)
}

// SentAppender uploads one message into a mailbox and returns the UID the
// server assigned to it (0 when the server does not report one).
type SentAppender interface {
	AppendToMailbox(ctx context.Context, userID, accountID, mailbox string, flags []string, raw []byte) (int64, error)
}
type LocalSentStore interface {
	StoreSentCopy(ctx context.Context, userID string, account *repository.Account, folder *repository.Folder, rawRFC822 []byte, remoteUID int64) error
}
type SentFolderPuller interface {
	PullSentFolder(ctx context.Context, userID, accountID, folderID string) error
}
type SentCopyRepository interface {
	SentFolderStore
	InsertMessage(ctx context.Context, userID string, msg repository.MessageHeader) (*repository.MessageHeader, error)
	SaveMessageBody(ctx context.Context, userID, messageID, plainUTF8, htmlUTF8 string) error
}
type sentSyncStateStore interface {
	UpdateFolderSyncState(ctx context.Context, userID, folderID string, uidValidity, uidNext, highestModSeq int64) error
	ListThreadCandidates(ctx context.Context, userID, accountID string, limit int) ([]repository.ThreadCandidate, error)
	ListThreadCandidatesByMessageIDs(ctx context.Context, userID string, ids []string) ([]repository.ThreadCandidate, error)
}

type SentCopyOptions struct {
	Store    SentFolderStore
	Appender SentAppender
	Local    LocalSentStore
	Puller   SentFolderPuller
	Delay    time.Duration
}

type SentCopyHandler struct{ opts SentCopyOptions }

func NewSentCopyHandler(opts SentCopyOptions) *SentCopyHandler {
	if opts.Delay == 0 {
		opts.Delay = SentCopyDelay
	}
	if opts.Local == nil {
		if repo, ok := opts.Store.(SentCopyRepository); ok {
			opts.Local = &RepoSentStore{Repo: repo, Appender: opts.Appender}
		}
	}
	return &SentCopyHandler{opts: opts}
}

func (h *SentCopyHandler) HandleSentCopy(ctx context.Context, userID string, account *repository.Account, rawRFC822 []byte) error {
	if h == nil {
		return fmt.Errorf("smtpengine: sent copy handler is not configured")
	}
	if account == nil || strings.TrimSpace(userID) == "" || len(rawRFC822) == 0 {
		return fmt.Errorf("%w: user id, account and raw message are required", repository.ErrInvalidArgument)
	}
	if account.UserID != "" && account.UserID != userID {
		return fmt.Errorf("account %s: %w", account.ID, repository.ErrNotFound)
	}
	if ShouldSkipImapAppend(account.ProviderCode, account.SMTPHost) {
		return h.pullSentFolder(ctx, userID, account)
	}
	return h.appendSentCopy(ctx, userID, account, rawRFC822)
}

func (h *SentCopyHandler) pullSentFolder(ctx context.Context, userID string, account *repository.Account) error {
	if h.opts.Puller == nil {
		return nil
	}
	folder, err := h.sentFolder(ctx, userID, account.ID)
	if err != nil {
		if errors.Is(err, ErrSentFolderMissing) {
			return nil
		}
		return err
	}
	if h.opts.Delay > 0 {
		timer := time.NewTimer(h.opts.Delay)
		defer timer.Stop()
		select {
		case <-timer.C:
		case <-ctx.Done():
			return ctx.Err()
		}
	}
	if err := h.opts.Puller.PullSentFolder(ctx, userID, account.ID, folder.ID); err != nil {
		return fmt.Errorf("smtpengine: pull sent folder of account %s: %w", account.ID, err)
	}
	return nil
}

func (h *SentCopyHandler) appendSentCopy(ctx context.Context, userID string, account *repository.Account, rawRFC822 []byte) error {
	folder, err := h.sentFolder(ctx, userID, account.ID)
	if err != nil {
		return err
	}
	if h.opts.Appender == nil {
		return fmt.Errorf("smtpengine: no IMAP appender configured for account %s", account.ID)
	}
	remoteUID, appendErr := h.opts.Appender.AppendToMailbox(ctx, userID, account.ID, folder.RemoteName, []string{`\Seen`}, rawRFC822)
	var localStoreErr error
	if h.opts.Local != nil {
		var localUID int64
		if appendErr == nil {
			localUID = remoteUID
		}
		localStoreErr = h.opts.Local.StoreSentCopy(ctx, userID, account, folder, rawRFC822, localUID)
	}
	if appendErr != nil {
		if localStoreErr != nil {
			return fmt.Errorf("smtpengine: append failed (%v) and local store failed: %w", appendErr, localStoreErr)
		}
		return fmt.Errorf("smtpengine: append sent copy of account %s: %w", account.ID, appendErr)
	}
	if localStoreErr != nil {
		return fmt.Errorf("smtpengine: store sent copy of account %s: %w", account.ID, localStoreErr)
	}
	return nil
}

func (h *SentCopyHandler) sentFolder(ctx context.Context, userID, accountID string) (*repository.Folder, error) {
	if h.opts.Store == nil {
		return nil, fmt.Errorf("smtpengine: no folder store configured")
	}
	folders, err := h.opts.Store.ListFoldersByAccount(ctx, userID, accountID)
	if err != nil {
		return nil, err
	}
	for i := range folders {
		if folders[i].Role == "sent" {
			return &folders[i], nil
		}
	}
	return nil, fmt.Errorf("%w: account %s", ErrSentFolderMissing, accountID)
}
