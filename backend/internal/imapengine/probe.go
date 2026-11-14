// Package imapengine will host Unifold's dual-connection IMAP engine in M2.
// For M1 it provides the add-mailbox connectivity probe: it logs in, performs
// NetEase's RFC 2971 ID handshake when needed, checks SMTP when the mailbox
// may send, and translates failures into bilingual diagnosis codes.
package imapengine

import (
	"context"
	"crypto/tls"
	"errors"
	"fmt"
	"net"
	"strconv"
	"strings"
	"time"

	"github.com/emersion/go-imap/v2"
	"github.com/emersion/go-imap/v2/imapclient"

	"github.com/unifold-project/unifold/backend/internal/autodiscover"
)

// Diagnosis codes returned to the wizard. They never carry a credential.
const (
	CodeOK              = "OK"
	CodeInvalidConfig   = "INVALID_CONFIG"
	CodeAuthFailed      = "AUTH_FAILED_NEED_APP_PASSWORD"
	CodeNeteaseUnsafe   = "NETEASE_UNSAFE_LOGIN"
	CodeTLSHandshake    = "TLS_HANDSHAKE_ERROR"
	CodeTimeout         = "TIMEOUT"
	CodeConnectionRefus = "CONNECTION_REFUSED"
	CodeHostNotFound    = "HOST_NOT_FOUND"
	CodeSMTPAuthFailed  = "SMTP_AUTH_FAILED"
	CodeSMTPError       = "SMTP_ERROR"
	CodeIMAPError       = "IMAP_ERROR"
)

// ProbeTotalTimeout bounds one whole connection test: IMAP and SMTP,
// including the NetEase "Unsafe Login" retry, share this single deadline.
const ProbeTotalTimeout = 20 * time.Second

// probeTotalTimeout is the deadline actually applied; tests shrink it.
var probeTotalTimeout = ProbeTotalTimeout

// Probe steps recorded in Diagnosis.Step when a test fails.
const (
	StepDNS         = "dns"
	StepConnect     = "connect"
	StepTLS         = "tls"
	StepGreeting    = "greeting"
	StepLogin       = "login"
	StepSMTPConnect = "smtp_connect"
	StepSMTPAuth    = "smtp_auth"
)

// stepError tags a probe failure with the step it happened in. Its text only
// carries the wrapped error, which never contains the credential.
type stepError struct {
	step string
	err  error
}

func (e *stepError) Error() string { return e.step + ": " + e.err.Error() }
func (e *stepError) Unwrap() error { return e.err }

func atStep(step string, err error) error {
	if err == nil {
		return nil
	}
	return &stepError{step: step, err: err}
}

// Config is everything the probe needs about one mailbox. Credential is the
// plaintext app password; it is never logged or echoed back.
type Config struct {
	EmailAddress string
	IMAPHost     string
	IMAPPort     int
	IMAPSecurity string
	IMAPUsername string
	SMTPHost     string
	SMTPPort     int
	SMTPSecurity string
	SMTPUsername string
	Credential   string
	SendIMAPID   bool
	ReceiveOnly  bool
}

// Diagnosis explains a failed probe in both languages.
type Diagnosis struct {
	Code      string `json:"code"`
	MessageZh string `json:"message_zh"`
	MessageEn string `json:"message_en"`
	Step      string `json:"step,omitempty"`
}

// Result is the JSON body of POST /api/v1/accounts/test.
type Result struct {
	OK         bool       `json:"ok"`
	IMAPOK     bool       `json:"imap_ok"`
	SMTPOK     *bool      `json:"smtp_ok,omitempty"`
	SendIMAPID bool       `json:"send_imap_id"`
	Detail     string     `json:"detail,omitempty"`
	Diagnosis  *Diagnosis `json:"diagnosis,omitempty"`
}

// TestAccountConnection probes IMAP, then SMTP unless the mailbox is
// receive-only. A login answered with "Unsafe Login" is retried once with the
// ID handshake enabled, which is how NetEase mailboxes recover. The whole test
// returns within probeTotalTimeout (ProbeTotalTimeout in production) and every
// connection it opened is closed when it returns or ctx is cancelled.
func TestAccountConnection(ctx context.Context, cfg Config) *Result {
	ctx, cancel := context.WithTimeout(ctx, probeTotalTimeout)
	defer cancel()
	if strings.TrimSpace(cfg.IMAPHost) == "" || cfg.Credential == "" {
		return &Result{Diagnosis: diagnosisFor(CodeInvalidConfig)}
	}
	if err := ctx.Err(); err != nil {
		return &Result{Diagnosis: diagnosisFor(CodeTimeout)}
	}

	idWanted := cfg.SendIMAPID || isNeteaseAddress(cfg.EmailAddress)
	idBeforeLogin := false
	err := probeIMAP(ctx, cfg, idBeforeLogin, idWanted)
	if err != nil && !idWanted && isUnsafeLogin(err) && ctx.Err() == nil {
		// Retry exactly once with ID ahead of LOGIN, as NetEase requires.
		idWanted, idBeforeLogin = true, true
		err = probeIMAP(ctx, cfg, idBeforeLogin, idWanted)
	}
	if err != nil {
		diagnosis := diagnose(ctx, err, "imap")
		return &Result{SendIMAPID: idWanted, Detail: detailOf(diagnosis),
			Diagnosis: diagnosis}
	}

	result := &Result{IMAPOK: true, SendIMAPID: idWanted}
	if !cfg.ReceiveOnly && strings.TrimSpace(cfg.SMTPHost) != "" {
		if err := probeSMTP(ctx, cfg); err != nil {
			diagnosis := diagnose(ctx, err, "smtp")
			return &Result{SendIMAPID: idWanted, IMAPOK: true, Detail: detailOf(diagnosis),
				Diagnosis: diagnosis}
		}
		smtpOK := true
		result.SMTPOK = &smtpOK
	}
	result.OK = true
	return result
}

// isNeteaseAddress reports whether the domain is one of the NetEase consumer
// mailboxes that reject clients without an ID handshake.
func isNeteaseAddress(email string) bool {
	_, domain, err := autodiscover.SplitEmail(email)
	if err != nil {
		return false
	}
	switch domain {
	case "163.com", "126.com", "yeah.net", "188.com":
		return true
	}
	return false
}

// probeIMAP dials, waits for the greeting, optionally sends ID, logs in and
// logs out again. Every failure is tagged with the step it happened in.
func probeIMAP(ctx context.Context, cfg Config, idBeforeLogin, idAfterLogin bool) error {
	client, unhook, err := dialIMAP(ctx, cfg)
	if err != nil {
		return err
	}
	defer unhook()
	defer client.Close()

	if idBeforeLogin {
		if err := sendID(client); err != nil {
			return atStep(StepLogin, err)
		}
	}
	if err := client.Login(usernameOf(cfg), cfg.Credential).Wait(); err != nil {
		return atStep(StepLogin, err)
	}
	if idAfterLogin && !idBeforeLogin {
		if err := sendID(client); err != nil {
			return atStep(StepLogin, err)
		}
	}
	_ = client.Logout().Wait() // the probe only needs LOGIN to succeed
	return nil
}

func sendID(client *imapclient.Client) error {
	_, err := client.ID(&imap.IDData{
		Name: "Unifold", Version: "1.0.0", Vendor: "UnifoldProject",
		Address: "support@unifold.local",
	}).Wait()
	if err != nil {
		return fmt.Errorf("imapengine: send IMAP ID: %w", err)
	}
	return nil
}

// dialIMAP reuses the sync engine's dialRawConn, ties the connection to ctx
// and waits for the server greeting before any command is sent: QQ Mail over
// TLS 1.3 drops commands that arrive ahead of its greeting. The returned
// unhook detaches the cancel hook; the caller still closes the client.
func dialIMAP(ctx context.Context, cfg Config) (*imapclient.Client, func() bool, error) {
	addr := net.JoinHostPort(cfg.IMAPHost, strconv.Itoa(portOf(cfg.IMAPPort, 993)))
	security := strings.ToLower(cfg.IMAPSecurity)
	options := &imapclient.Options{
		TLSConfig: &tls.Config{ServerName: cfg.IMAPHost, MinVersion: tls.VersionTLS12},
	}
	conn, err := dialRawConn(ctx, addr, security, options.TLSConfig)
	if err != nil {
		return nil, nil, atStep(dialStep(err, security), err)
	}
	unhook := closeOnCancel(ctx, conn)
	if deadline, ok := ctx.Deadline(); ok {
		_ = conn.SetDeadline(deadline)
	}

	var client *imapclient.Client
	if security == "starttls" {
		// NewStartTLS reads the greeting before it sends STARTTLS.
		if client, err = imapclient.NewStartTLS(conn, options); err != nil {
			unhook()
			_ = conn.Close()
			return nil, nil, atStep(StepTLS, err)
		}
		return client, unhook, nil
	}
	client = imapclient.New(conn, options)
	if err := client.WaitGreeting(); err != nil {
		unhook()
		_ = client.Close()
		return nil, nil, atStep(StepGreeting, err)
	}
	return client, unhook, nil
}

// dialStep tells a failed name lookup or TCP connect from a failed TLS
// handshake, which dialRawConn performs in one call for implicit TLS.
func dialStep(err error, security string) string {
	var dnsErr *net.DNSError
	if errors.As(err, &dnsErr) {
		return StepDNS
	}
	var opErr *net.OpError
	if security == "starttls" || security == "none" ||
		(errors.As(err, &opErr) && opErr.Op == "dial") {
		return StepConnect
	}
	return StepTLS
}
