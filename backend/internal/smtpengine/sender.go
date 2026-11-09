// Package smtpengine sends mail through one mailbox account's SMTP settings.
package smtpengine

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/tls"
	"encoding/hex"
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"

	"github.com/wneessen/go-mail"

	"github.com/unifold-project/unifold/backend/internal/crypto"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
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
	rateLimitedProviders  = map[string]bool{
		"163": true, "126": true, "yeah": true, "qq": true, "tencent_exmail": true,
		"netease": true, "netease_163": true, "netease_126": true, "netease_yeah": true, "netease_qiye": true,
	}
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
}
type SendResult struct {
	MessageID, AnsweredMessageID string
	Raw                          []byte
	SkippedAppend                bool
}
type tokenBucket struct {
	mu     sync.Mutex
	limit  int
	period time.Duration
	tokens float64
	last   time.Time
}
type Sender struct {
	accounts          AccountStore
	marker            AnswerMarker
	kek               []byte
	RateLimit         int
	RateWait, Timeout time.Duration
	Now               func() time.Time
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
	if len(trimAll(req.To))+len(trimAll(req.CC))+len(trimAll(req.BCC)) == 0 ||
		(strings.TrimSpace(req.BodyText) == "" && strings.TrimSpace(req.BodyHTML) == "") {
		return nil, fmt.Errorf("%w: recipient and body are required", ErrInvalidRequest)
	}
	if err := s.waitForToken(ctx, account); err != nil {
		return nil, err
	}
	credential, err := s.credential(account)
	if err != nil {
		return nil, err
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
	if req.InReplyToMessageID != "" {
		if err := s.markAnswered(ctx, userID, req.InReplyToMessageID, orig); err != nil {
			return nil, fmt.Errorf("smtpengine: mark message %s answered: %w", req.InReplyToMessageID, err)
		}
	}
	return &SendResult{
		MessageID: messageID, AnsweredMessageID: req.InReplyToMessageID,
		Raw: raw.Bytes(), SkippedAppend: ShouldSkipImapAppend(account.ProviderCode, account.SMTPHost),
	}, nil
}

func (s *Sender) credential(account *repository.Account) (string, error) {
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
	sum := sha256.Sum256([]byte(messageID))
	msg := mail.NewMsg(mail.WithNoDefaultUserAgent())
	msg.SetBoundary("unifold-" + hex.EncodeToString(sum[:16]))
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
	msg.SetBodyString(mail.TypeTextPlain, req.BodyText)
	if html := strings.TrimSpace(req.BodyHTML); html != "" {
		msg.AddAlternativeString(mail.TypeTextHTML, html)
	}
	return msg, messageID, nil
}

func (s *Sender) now() time.Time {
	if s.Now != nil {
		return s.Now()
	}
	return time.Now()
}
func (s *Sender) resolveReplyHeaders(ctx context.Context, userID, replyToID string) (string, string, *repository.MessageHeader) {
	if replyToID = strings.Trim(strings.TrimSpace(replyToID), "<>"); replyToID == "" {
		return "", "", nil
	}
	fallback := "<" + replyToID + ">"
	for _, candidate := range []any{s.accounts, s.marker} {
		if g, ok := candidate.(MessageGetter); ok && g != nil {
			if orig, err := g.GetMessage(ctx, userID, replyToID); err == nil && orig != nil {
				if rfcID := strings.Trim(strings.TrimSpace(orig.MessageID), "<>"); rfcID != "" {
					b, refs := "<"+rfcID+">", strings.TrimSpace(orig.ReferencesHeader)
					if refs == "" {
						return b, b, orig
					}
					if !strings.Contains(refs, rfcID) {
						refs += " " + b
					}
					return b, refs, orig
				}
				return fallback, fallback, orig
			}
		}
	}
	return fallback, fallback, nil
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

func dialAndSend(ctx context.Context, account *repository.Account, credential string, msg *mail.Msg) error {
	host, port, username := strings.TrimSpace(account.SMTPHost), max(account.SMTPPort, 0), strings.TrimSpace(account.SMTPUsername)
	if host == "" {
		return fmt.Errorf("%w: account %s has no SMTP host", ErrInvalidRequest, account.ID)
	}
	if port == 0 {
		port = 465
	}
	if username == "" {
		username = account.EmailAddress
	}
	opts := []mail.Option{
		mail.WithPort(port), mail.WithTimeout(DefaultSendTimeout),
		mail.WithUsername(username), mail.WithPassword(credential), mail.WithSMTPAuth(mail.SMTPAuthPlain),
		mail.WithTLSConfig(&tls.Config{ServerName: host, MinVersion: tls.VersionTLS12}),
	}
	switch strings.ToLower(strings.TrimSpace(account.SMTPSecurity)) {
	case "none":
		opts = append(opts, mail.WithTLSPolicy(mail.NoTLS))
	case "starttls":
		opts = append(opts, mail.WithTLSPolicy(mail.TLSMandatory))
	default:
		opts = append(opts, mail.WithSSL())
	}
	client, err := mail.NewClient(host, opts...)
	if err != nil {
		return err
	}
	return client.DialAndSendWithContext(ctx, msg)
}

func (b *tokenBucket) take(now time.Time) bool {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.last.IsZero() {
		b.last = now
	} else if elapsed := now.Sub(b.last); elapsed > 0 {
		b.tokens = min(float64(b.limit), b.tokens+elapsed.Seconds()*float64(b.limit)/b.period.Seconds())
		b.last = now
	}
	if b.tokens < 1 {
		return false
	}
	b.tokens--
	return true
}

func (s *Sender) waitForToken(ctx context.Context, account *repository.Account) error {
	limit, wait := s.RateLimit, DefaultRateWait
	if s.RateWait > 0 {
		wait = s.RateWait
	}
	if limit <= 0 && rateLimitedProviders[strings.ToLower(strings.TrimSpace(account.ProviderCode))] {
		limit = DefaultRateLimit
	}
	if limit <= 0 {
		return nil
	}
	s.mu.Lock()
	if s.buckets == nil {
		s.buckets = make(map[string]*tokenBucket)
	}
	bucket, ok := s.buckets[account.ID]
	if !ok || bucket.limit != limit {
		bucket = &tokenBucket{limit: limit, period: time.Minute, tokens: float64(limit)}
		s.buckets[account.ID] = bucket
	}
	s.mu.Unlock()
	for deadline := s.now().Add(wait); !bucket.take(s.now()); {
		if s.now().After(deadline) {
			return fmt.Errorf("%w: account %s allows %d messages per minute", ErrRateLimited, account.ID, limit)
		}
		select {
		case <-time.After(50 * time.Millisecond):
		case <-ctx.Done():
			return ctx.Err()
		}
	}
	return nil
}
