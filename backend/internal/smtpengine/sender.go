// Package smtpengine sends mail through one mailbox account's SMTP settings.
package smtpengine

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"sync"
	"time"

	"github.com/wneessen/go-mail"

	"github.com/unifold-project/unifold/backend/internal/crypto"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
	"github.com/unifold-project/unifold/backend/internal/sanitizer"
)

const (
	DefaultRateLimit   = 10
	DefaultSendTimeout = 60 * time.Second
	DefaultRateWait    = 60 * time.Second
	actionMarkAnswered = "MARK_ANSWERED"
)

var (
	// ErrAccountReceiveOnly maps onto the API error code ERR_ACCOUNT_RECEIVE_ONLY.
	ErrAccountReceiveOnly = errors.New("smtpengine: account is receive only")
	ErrRateLimited        = errors.New("smtpengine: send rate limit exceeded")
	ErrAccountNotFound    = errors.New("smtpengine: account not found")
	ErrInvalidRequest     = errors.New("smtpengine: invalid send request")
)

type AccountStore interface {
	GetAccount(ctx context.Context, userID, accountID string) (*repository.Account, error)
}
type MessageGetter interface {
	GetMessage(ctx context.Context, userID, messageID string) (*repository.MessageHeader, error)
}
type AnswerMarker interface {
	ApplyBatchAction(ctx context.Context, userID string, messageIDs []string, actionType string, targetFolderID string) error
}
type flagBatchUpdater interface {
	UpdateMessageFlagsBatch(ctx context.Context, userID, folderID string, changes []repository.UIDFlagUpdate) error
}

type SendRequest struct {
	AccountID, Subject, BodyText, BodyHTML, InReplyToMessageID string
	To, CC, BCC                                                []string
	Attachments                                                []OutgoingAttachment
}
type SendResult struct {
	MessageID, AnsweredMessageID string
	Raw                          []byte
	SkippedAppend                bool
	AnsweredMarkFailed           bool
}
type Sender struct {
	accounts          AccountStore
	marker            AnswerMarker
	kek               []byte
	RateLimit         int
	RateWait, Timeout time.Duration
	Now               func() time.Time
	OAuth             TokenSource // nil: OAuth2 mailboxes cannot send
	SendFunc          func(ctx context.Context, account *repository.Account, credential string, msg *mail.Msg) error
	mu                sync.Mutex
	buckets           map[string]*tokenBucket
}

func NewSender(accounts AccountStore, marker AnswerMarker, kek []byte) *Sender {
	return &Sender{
		accounts: accounts, marker: marker, kek: kek, RateWait: DefaultRateWait,
		Timeout: DefaultSendTimeout, Now: time.Now, buckets: make(map[string]*tokenBucket),
	}
}

func (s *Sender) SendEmail(ctx context.Context, userID string, req SendRequest) (*SendResult, error) {
	if s == nil || s.accounts == nil {
		return nil, fmt.Errorf("smtpengine: sender is not configured")
	}
	if err := validateOutgoing(req); err != nil {
		return nil, err
	}
	if strings.TrimSpace(userID) == "" || strings.TrimSpace(req.AccountID) == "" {
		return nil, fmt.Errorf("%w: user id and account id are required", ErrInvalidRequest)
	}
	account, err := s.accounts.GetAccount(ctx, userID, req.AccountID)
	if err != nil {
		if errors.Is(err, repository.ErrNotFound) {
			return nil, fmt.Errorf("%w: account %s", ErrAccountNotFound, req.AccountID)
		}
		return nil, err
	}
	if account.UserID != "" && account.UserID != userID {
		return nil, fmt.Errorf("%w: account %s", ErrAccountNotFound, req.AccountID)
	}
	if account.ReceiveOnly {
		return nil, fmt.Errorf("%w: account %s", ErrAccountReceiveOnly, account.ID)
	}
	if err := s.waitForToken(ctx, account); err != nil {
		return nil, err
	}
	credential, err := s.credential(ctx, account)
	if err != nil {
		return nil, err
	}
	if len(req.Attachments) > 0 {
		release, err := acquireAttachmentSlot(ctx)
		if err != nil {
			return nil, err
		}
		defer release()
	}
	inReplyTo, references, orig := s.resolveReplyHeaders(ctx, userID, req.InReplyToMessageID)
	msg, messageID, err := s.buildMessage(account, req, inReplyTo, references)
	if err != nil {
		return nil, err
	}
	var raw bytes.Buffer
	if _, err := msg.WriteTo(&raw); err != nil {
		return nil, fmt.Errorf("smtpengine: render message: %w", err)
	}
	if err := s.submit(ctx, account, credential, msg); err != nil {
		return nil, err
	}
	var answeredMarkFailed bool
	if req.InReplyToMessageID != "" {
		if err := s.markAnswered(ctx, userID, req.InReplyToMessageID, orig); err != nil {
			slog.Warn("smtpengine: mark answered failed after send", "message_id", req.InReplyToMessageID, "error", err)
			answeredMarkFailed = true
		}
	}
	return &SendResult{
		MessageID: messageID, AnsweredMessageID: req.InReplyToMessageID,
		Raw: raw.Bytes(), SkippedAppend: ShouldSkipImapAppend(account.ProviderCode, account.SMTPHost),
		AnsweredMarkFailed: answeredMarkFailed,
	}, nil
}

// credential returns what goes into the SMTP password slot: a freshly fetched
// access token for OAuth2 mailboxes, the sealed app password otherwise.
func (s *Sender) credential(ctx context.Context, account *repository.Account) (string, error) {
	if account.AuthType == authTypeOAuth2 {
		return s.oauthCredential(ctx, account)
	}
	if len(s.kek) != crypto.KeySize {
		return "", fmt.Errorf("smtpengine: master key must be %d bytes", crypto.KeySize)
	}
	plain, err := crypto.OpenCredential(s.kek, account.EncryptedCredential, account.EncryptedDEK)
	if err != nil {
		return "", fmt.Errorf("smtpengine: open credential of account %s: %w", account.ID, err)
	}
	defer clear(plain)
	return string(plain), nil
}

func (s *Sender) buildMessage(account *repository.Account, req SendRequest, inReplyTo, references string) (*mail.Msg, string, error) {
	var buf [16]byte
	if _, err := rand.Read(buf[:]); err != nil {
		return nil, "", fmt.Errorf("smtpengine: generate message id: %w", err)
	}
	domain := "unifold.local"
	if at := strings.LastIndexByte(account.EmailAddress, '@'); at >= 0 && at+1 < len(account.EmailAddress) {
		domain = account.EmailAddress[at+1:]
	}
	messageID := fmt.Sprintf("%d.%s@%s", time.Now().UnixNano(), hex.EncodeToString(buf[:]), domain)
	msg := mail.NewMsg(mail.WithNoDefaultUserAgent())
	if len(req.Attachments) == 0 {
		// A fixed boundary would be shared by the mixed and alternative parts.
		sum := sha256.Sum256([]byte(messageID))
		msg.SetBoundary("unifold-" + hex.EncodeToString(sum[:16]))
	}
	if err := msg.FromFormat(account.DisplayName, account.EmailAddress); err != nil {
		return nil, "", fmt.Errorf("%w: from address: %v", ErrInvalidRequest, err)
	}
	for _, grp := range []struct {
		vals []string
		fn   func(...string) error
	}{{req.To, msg.To}, {req.CC, msg.Cc}, {req.BCC, msg.Bcc}} {
		if addrs := trimAll(grp.vals); len(addrs) > 0 {
			if err := grp.fn(addrs...); err != nil {
				return nil, "", fmt.Errorf("%w: recipient address: %v", ErrInvalidRequest, err)
			}
		}
	}
	msg.Subject(req.Subject)
	msg.SetMessageIDWithValue(messageID)
	msg.SetDateWithValue(s.now())
	msg.SetGenHeader(mail.HeaderXMailer, "Unifold")
	if inReplyTo != "" {
		msg.SetGenHeader(mail.HeaderInReplyTo, inReplyTo)
		msg.SetGenHeader(mail.HeaderReferences, references)
	}
	var html string
	if strings.TrimSpace(req.BodyHTML) != "" {
		html = sanitizer.CleanOutgoingHTML(req.BodyHTML)
	}
	text := req.BodyText
	if strings.TrimSpace(text) == "" && html != "" {
		text = sanitizer.SanitizeHTMLToRenderedText(html)
	}
	if strings.TrimSpace(text) == "" && html == "" {
		return nil, "", fmt.Errorf("%w: 正文不能为空", ErrInvalidRequest)
	}
	msg.SetBodyString(mail.TypeTextPlain, text)
	if html != "" {
		msg.AddAlternativeString(mail.TypeTextHTML, html)
	}
	if err := attachAll(msg, req.Attachments); err != nil {
		return nil, "", err
	}
	return msg, messageID, nil
}

func (s *Sender) now() time.Time {
	if s.Now != nil {
		return s.Now()
	}
	return time.Now()
}
func (s *Sender) markAnswered(ctx context.Context, userID, replyToID string, orig *repository.MessageHeader) error {
	if s.marker == nil {
		return nil
	}
	if err := s.marker.ApplyBatchAction(ctx, userID, []string{replyToID}, actionMarkAnswered, ""); err == nil || !errors.Is(err, repository.ErrInvalidArgument) {
		return err
	}
	if orig != nil {
		if u, ok := s.marker.(flagBatchUpdater); ok {
			change := repository.UIDFlagUpdate{UID: orig.RemoteUID, IsRead: true, IsStarred: orig.IsStarred, IsAnswered: true, ModSeq: orig.ModSeq}
			if err := u.UpdateMessageFlagsBatch(ctx, userID, orig.FolderID, []repository.UIDFlagUpdate{change}); err != nil {
				return err
			}
		}
	}
	return s.marker.ApplyBatchAction(ctx, userID, []string{replyToID}, repository.ActionMarkRead, "")
}
func (s *Sender) submit(ctx context.Context, account *repository.Account, credential string, msg *mail.Msg) error {
	timeout, send := s.Timeout, s.SendFunc
	if timeout <= 0 {
		timeout = DefaultSendTimeout
	}
	if send == nil {
		send = dialAndSend
	}
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	if err := send(ctx, account, credential, msg); err != nil {
		return fmt.Errorf("smtpengine: send via %s: %w", account.SMTPHost, err)
	}
	return nil
}

func trimAll(values []string) (out []string) {
	for _, value := range values {
		if trimmed := strings.TrimSpace(value); trimmed != "" {
			out = append(out, trimmed)
		}
	}
	return out
}
