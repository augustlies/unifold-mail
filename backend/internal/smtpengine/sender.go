// Package smtpengine sends mail through the SMTP settings of one mailbox
// account and keeps the "Sent" folder free of duplicates (docs/BLUEPRINT.md
// §2.6, docs/DECISIONS.md D-13).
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
	// DefaultRateLimit is the per-minute submission budget of a mailbox.
	DefaultRateLimit = 10
	// DefaultSendTimeout bounds one SMTP submission.
	DefaultSendTimeout = 60 * time.Second
	// DefaultRateWait bounds how long a send waits for a free token.
	DefaultRateWait = 60 * time.Second

	actionMarkAnswered = "MARK_ANSWERED"
)

var (
	// ErrAccountReceiveOnly maps onto the API error code ERR_ACCOUNT_RECEIVE_ONLY.
	ErrAccountReceiveOnly = errors.New("smtpengine: account is receive only")
	ErrRateLimited        = errors.New("smtpengine: send rate limit exceeded")
	ErrAccountNotFound    = errors.New("smtpengine: account not found")
	ErrInvalidRequest     = errors.New("smtpengine: invalid send request")
)

var rateLimitedProviders = map[string]bool{
	"163": true, "126": true, "yeah": true, "qq": true, "tencent_exmail": true,
	"netease": true, "netease_163": true, "netease_126": true,
	"netease_yeah": true, "netease_qiye": true,
}

// AccountStore is the account slice of the repository the sender needs.
type AccountStore interface {
	GetAccount(ctx context.Context, userID, accountID string) (*repository.Account, error)
}

// AnswerMarker flags the original message of a reply as answered, locally and
// in the sync queue.
type AnswerMarker interface {
	ApplyBatchAction(ctx context.Context, userID string, messageIDs []string, actionType string, targetFolderID string) error
}

// SendRequest is one outgoing message.
type SendRequest struct {
	AccountID          string
	To                 []string
	CC                 []string
	BCC                []string
	Subject            string
	BodyText           string
	BodyHTML           string
	InReplyToMessageID string
}

// SendResult reports what the submission did.
type SendResult struct {
	MessageID         string
	Raw               []byte
	SkippedAppend     bool
	AnsweredMessageID string
}

// Sender submits mail through the SMTP settings of one mailbox account.
type Sender struct {
	accounts  AccountStore
	marker    AnswerMarker
	kek       []byte
	RateLimit int
	RateWait  time.Duration
	Timeout   time.Duration
	Now       func() time.Time
	SendFunc  func(ctx context.Context, account *repository.Account, credential string, msg *mail.Msg) error

	mu      sync.Mutex
	buckets map[string]*tokenBucket
}

// NewSender wires a sender to the repository and the master key.
func NewSender(accounts AccountStore, marker AnswerMarker, kek []byte) *Sender {
	return &Sender{
		accounts: accounts, marker: marker, kek: kek,
		RateWait: DefaultRateWait, Timeout: DefaultSendTimeout,
		Now: time.Now, buckets: make(map[string]*tokenBucket),
	}
}

// SendEmail submits one message for userID.
func (s *Sender) SendEmail(ctx context.Context, userID string, req SendRequest) (*SendResult, error) {
	if s == nil || s.accounts == nil {
		return nil, fmt.Errorf("smtpengine: sender is not configured")
	}
	if strings.TrimSpace(userID) == "" {
		return nil, fmt.Errorf("%w: user id is required", ErrInvalidRequest)
	}
	account, err := s.loadAccount(ctx, userID, req.AccountID)
	if err != nil {
		return nil, err
	}
	if account.ReceiveOnly {
		return nil, fmt.Errorf("%w: account %s", ErrAccountReceiveOnly, account.ID)
	}
	if err := validateRequest(req); err != nil {
		return nil, err
	}
	if err := s.waitForToken(ctx, account); err != nil {
		return nil, err
	}
	credential, err := s.credential(account)
	if err != nil {
		return nil, err
	}
	msg, messageID, err := s.buildMessage(account, req)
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

	result := &SendResult{
		MessageID:     messageID,
		Raw:           raw.Bytes(),
		SkippedAppend: ShouldSkipImapAppend(account.ProviderCode, account.SMTPHost),
	}
	if req.InReplyToMessageID != "" {
		if err := s.markAnswered(ctx, userID, req.InReplyToMessageID); err != nil {
			return nil, err
		}
		result.AnsweredMessageID = req.InReplyToMessageID
	}
	return result, nil
}

func (s *Sender) loadAccount(ctx context.Context, userID, accountID string) (*repository.Account, error) {
	if strings.TrimSpace(accountID) == "" {
		return nil, fmt.Errorf("%w: account id is required", ErrInvalidRequest)
	}
	account, err := s.accounts.GetAccount(ctx, userID, accountID)
	if err != nil {
		if errors.Is(err, repository.ErrNotFound) {
			return nil, fmt.Errorf("%w: account %s", ErrAccountNotFound, accountID)
		}
		return nil, err
	}
	if account.UserID != "" && account.UserID != userID {
		return nil, fmt.Errorf("%w: account %s", ErrAccountNotFound, accountID)
	}
	return account, nil
}

func validateRequest(req SendRequest) error {
	if len(trimAll(req.To))+len(trimAll(req.CC))+len(trimAll(req.BCC)) == 0 {
		return fmt.Errorf("%w: at least one recipient is required", ErrInvalidRequest)
	}
	if strings.TrimSpace(req.BodyText) == "" && strings.TrimSpace(req.BodyHTML) == "" {
		return fmt.Errorf("%w: a text or HTML body is required", ErrInvalidRequest)
	}
	return nil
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

func (s *Sender) buildMessage(account *repository.Account, req SendRequest) (*mail.Msg, string, error) {
	messageID, err := newMessageID(account.EmailAddress)
	if err != nil {
		return nil, "", err
	}
	msg := mail.NewMsg(mail.WithNoDefaultUserAgent())
	msg.SetBoundary(boundaryFor(messageID))
	if err := msg.FromFormat(account.DisplayName, account.EmailAddress); err != nil {
		return nil, "", fmt.Errorf("%w: from address: %v", ErrInvalidRequest, err)
	}
	if to := trimAll(req.To); len(to) > 0 {
		if err := msg.To(to...); err != nil {
			return nil, "", fmt.Errorf("%w: to address: %v", ErrInvalidRequest, err)
		}
	}
	if cc := trimAll(req.CC); len(cc) > 0 {
		if err := msg.Cc(cc...); err != nil {
			return nil, "", fmt.Errorf("%w: cc address: %v", ErrInvalidRequest, err)
		}
	}
	if bcc := trimAll(req.BCC); len(bcc) > 0 {
		if err := msg.Bcc(bcc...); err != nil {
			return nil, "", fmt.Errorf("%w: bcc address: %v", ErrInvalidRequest, err)
		}
	}
	msg.Subject(req.Subject)
	msg.SetMessageIDWithValue(messageID)
	msg.SetDateWithValue(s.now())
	msg.SetGenHeader(mail.HeaderXMailer, "Unifold")
	if replyTo := strings.Trim(strings.TrimSpace(req.InReplyToMessageID), "<>"); replyTo != "" {
		msg.SetGenHeader(mail.HeaderInReplyTo, "<"+replyTo+">")
		msg.SetGenHeader(mail.HeaderReferences, "<"+replyTo+">")
	}
	msg.SetBodyString(mail.TypeTextPlain, req.BodyText)
	if html := strings.TrimSpace(req.BodyHTML); html != "" {
		msg.AddAlternativeString(mail.TypeTextHTML, html)
	}
	return msg, messageID, nil
}

func (s *Sender) submit(ctx context.Context, account *repository.Account, credential string, msg *mail.Msg) error {
	timeout := s.Timeout
	if timeout <= 0 {
		timeout = DefaultSendTimeout
	}
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	send := s.SendFunc
	if send == nil {
		send = dialAndSend
	}
	if err := send(ctx, account, credential, msg); err != nil {
		return fmt.Errorf("smtpengine: send via %s: %w", account.SMTPHost, err)
	}
	return nil
}

func (s *Sender) markAnswered(ctx context.Context, userID, messageID string) error {
	if s.marker == nil {
		return nil
	}
	if err := s.marker.ApplyBatchAction(ctx, userID, []string{messageID}, actionMarkAnswered, ""); err != nil {
		return fmt.Errorf("smtpengine: mark message %s answered: %w", messageID, err)
	}
	return nil
}

func newMessageID(emailAddress string) (string, error) {
	var buf [16]byte
	if _, err := rand.Read(buf[:]); err != nil {
		return "", fmt.Errorf("smtpengine: generate message id: %w", err)
	}
	domain := "unifold.local"
	if at := strings.LastIndexByte(emailAddress, '@'); at >= 0 && at+1 < len(emailAddress) {
		domain = emailAddress[at+1:]
	}
	return fmt.Sprintf("%d.%s@%s", time.Now().UnixNano(), hex.EncodeToString(buf[:]), domain), nil
}

func boundaryFor(messageID string) string {
	sum := sha256.Sum256([]byte(messageID))
	return "unifold-" + hex.EncodeToString(sum[:16])
}

func trimAll(values []string) []string {
	out := make([]string, 0, len(values))
	for _, value := range values {
		if trimmed := strings.TrimSpace(value); trimmed != "" {
			out = append(out, trimmed)
		}
	}
	return out
}

func dialAndSend(ctx context.Context, account *repository.Account, credential string, msg *mail.Msg) error {
	host := strings.TrimSpace(account.SMTPHost)
	if host == "" {
		return fmt.Errorf("%w: account %s has no SMTP host", ErrInvalidRequest, account.ID)
	}
	port := account.SMTPPort
	if port <= 0 {
		port = 465
	}
	username := strings.TrimSpace(account.SMTPUsername)
	if username == "" {
		username = account.EmailAddress
	}
	opts := []mail.Option{
		mail.WithPort(port),
		mail.WithTimeout(DefaultSendTimeout),
		mail.WithUsername(username),
		mail.WithPassword(credential),
		mail.WithSMTPAuth(mail.SMTPAuthPlain),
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

func (s *Sender) bucketOf(accountID string, limit int) *tokenBucket {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.buckets == nil {
		s.buckets = make(map[string]*tokenBucket)
	}
	bucket, ok := s.buckets[accountID]
	if !ok || bucket.limit != limit {
		bucket = &tokenBucket{limit: limit, period: time.Minute, tokens: float64(limit)}
		s.buckets[accountID] = bucket
	}
	return bucket
}

func (s *Sender) now() time.Time {
	if s.Now != nil {
		return s.Now()
	}
	return time.Now()
}
