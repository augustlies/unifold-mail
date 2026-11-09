package smtpengine

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime"
	"mime/multipart"
	"mime/quotedprintable"
	"net/mail"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/emersion/go-imap/v2"
	"github.com/emersion/go-imap/v2/imapclient"

	"github.com/unifold-project/unifold/backend/internal/db/repository"
	"github.com/unifold-project/unifold/backend/internal/imapengine"
)

var (
	ErrSentFolderMissing = errors.New("smtpengine: account has no sent folder")
	localSentUIDSeq      atomic.Int64
	autoSaveProviders    = map[string]bool{"gmail": true, "qq": true, "tencent_exmail": true, "outlook": true}
	autoSaveHosts        = []string{"gmail.com", "qq.com", "outlook.com", "office365.com"}
)

const SentCopyDelay = 2 * time.Second

func ShouldSkipImapAppend(providerCode, smtpHost string) bool {
	if autoSaveProviders[strings.ToLower(strings.TrimSpace(providerCode))] {
		return true
	}
	host := strings.ToLower(strings.TrimSpace(smtpHost))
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
type SentAppender interface {
	AppendToMailbox(ctx context.Context, userID, accountID, mailbox string, flags []string, raw []byte) error
}
type LocalSentStore interface {
	StoreSentCopy(ctx context.Context, userID string, account *repository.Account, folder *repository.Folder, rawRFC822 []byte) error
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
	if err := h.opts.Appender.AppendToMailbox(ctx, userID, account.ID, folder.RemoteName, []string{`\Seen`}, rawRFC822); err != nil {
		return fmt.Errorf("smtpengine: append sent copy of account %s: %w", account.ID, err)
	}
	if h.opts.Local == nil {
		return nil
	}
	if err := h.opts.Local.StoreSentCopy(ctx, userID, account, folder, rawRFC822); err != nil {
		return fmt.Errorf("smtpengine: store sent copy of account %s: %w", account.ID, err)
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

func parseSentRFC822(account *repository.Account, folder *repository.Folder, raw []byte) (repository.MessageHeader, string, string) {
	now := time.Now().UnixMilli()
	uid := folder.UIDNext
	if uid <= 0 {
		uid = now*1000 + localSentUIDSeq.Add(1)%1000
	}
	hdr := repository.MessageHeader{
		AccountID: account.ID, FolderID: folder.ID, RemoteUID: uid,
		FromName: account.DisplayName, FromAddress: account.EmailAddress,
		ToJSON: "[]", CcJSON: "[]", BccJSON: "[]", ReplyToJSON: "[]",
		IsRead: true, SizeBytes: int64(len(raw)), SentAt: now, ReceivedAt: now,
	}
	parsed, err := mail.ReadMessage(bytes.NewReader(raw))
	if err != nil {
		return hdr, string(raw), ""
	}
	h := parsed.Header
	hdr.MessageID = imapengine.NormalizeMessageID(h.Get("Message-ID"))
	hdr.InReplyTo, hdr.ReferencesHeader = strings.TrimSpace(h.Get("In-Reply-To")), strings.TrimSpace(h.Get("References"))
	hdr.Subject = imapengine.DecodeRFC2047Header(h.Get("Subject"))
	hdr.ToJSON, hdr.CcJSON = formatAddrListJSON(h.Get("To")), formatAddrListJSON(h.Get("Cc"))
	if d, err := h.Date(); err == nil && !d.IsZero() {
		hdr.SentAt, hdr.ReceivedAt = d.UnixMilli(), d.UnixMilli()
	}
	plain, html := extractMIMEBodies(h.Get("Content-Type"), h.Get("Content-Transfer-Encoding"), parsed.Body)
	hdr.Snippet = imapengine.ExtractSnippet(plain, html)
	return hdr, plain, html
}

func formatAddrListJSON(raw string) string {
	addrs, err := mail.ParseAddressList(raw)
	if err != nil || len(addrs) == 0 {
		return "[]"
	}
	type item struct {
		Name    string `json:"name"`
		Address string `json:"address"`
	}
	out := make([]item, 0, len(addrs))
	for _, a := range addrs {
		out = append(out, item{Name: a.Name, Address: a.Address})
	}
	b, _ := json.Marshal(out)
	return string(b)
}

func extractMIMEBodies(contentType, transferEnc string, r io.Reader) (plain, html string) {
	if strings.EqualFold(strings.TrimSpace(transferEnc), "quoted-printable") {
		r = quotedprintable.NewReader(r)
	}
	mediaType, params, err := mime.ParseMediaType(contentType)
	if err != nil {
		b, _ := io.ReadAll(r)
		return string(b), ""
	}
	if strings.HasPrefix(mediaType, "multipart/") && params["boundary"] != "" {
		mr := multipart.NewReader(r, params["boundary"])
		for {
			p, err := mr.NextPart()
			if err != nil {
				break
			}
			pt, pb := extractMIMEBodies(p.Header.Get("Content-Type"), p.Header.Get("Content-Transfer-Encoding"), p)
			if pt != "" && plain == "" {
				plain = pt
			}
			if pb != "" && html == "" {
				html = pb
			}
		}
		return plain, html
	}
	b, _ := io.ReadAll(r)
	if strings.EqualFold(mediaType, "text/html") {
		return "", string(b)
	}
	return string(b), ""
}
