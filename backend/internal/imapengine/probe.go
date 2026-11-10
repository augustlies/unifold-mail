// Package imapengine will host Unifold's dual-connection IMAP engine in M2.
// For M1 it provides the add-mailbox connectivity probe: it logs in, performs
// NetEase's RFC 2971 ID handshake when needed, checks SMTP when the mailbox
// may send, and translates failures into bilingual diagnosis codes.
package imapengine

import (
	"context"
	"crypto/tls"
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

// ProbeTimeout bounds one protocol check.
const ProbeTimeout = 10 * time.Second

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
// ID handshake enabled, which is how NetEase mailboxes recover.
func TestAccountConnection(ctx context.Context, cfg Config) *Result {
	if strings.TrimSpace(cfg.IMAPHost) == "" || cfg.Credential == "" {
		return &Result{Diagnosis: diagnosisFor(CodeInvalidConfig)}
	}
	if err := ctx.Err(); err != nil {
		return &Result{Diagnosis: diagnosisFor(CodeTimeout)}
	}

	idWanted := cfg.SendIMAPID || isNeteaseAddress(cfg.EmailAddress)
	idBeforeLogin := false
	err := probeIMAP(cfg, idBeforeLogin, idWanted)
	if err != nil && !idWanted && isUnsafeLogin(err) {
		// Retry exactly once with ID ahead of LOGIN, as NetEase requires.
		idWanted, idBeforeLogin = true, true
		err = probeIMAP(cfg, idBeforeLogin, idWanted)
	}
	if err != nil {
		return &Result{SendIMAPID: idWanted, Detail: err.Error(),
			Diagnosis: diagnose(err, "imap")}
	}

	result := &Result{IMAPOK: true, SendIMAPID: idWanted}
	if !cfg.ReceiveOnly && strings.TrimSpace(cfg.SMTPHost) != "" {
		if err := probeSMTP(cfg); err != nil {
			return &Result{SendIMAPID: idWanted, IMAPOK: true, Detail: err.Error(),
				Diagnosis: diagnose(err, "smtp")}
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

// probeIMAP dials, optionally sends ID, logs in and logs out again.
func probeIMAP(cfg Config, idBeforeLogin, idAfterLogin bool) error {
	client, err := dialIMAP(cfg)
	if err != nil {
		return err
	}
	defer client.Close()

	if idBeforeLogin {
		if err := sendID(client); err != nil {
			return err
		}
	}
	if err := client.Login(usernameOf(cfg), cfg.Credential).Wait(); err != nil {
		return err
	}
	if idAfterLogin && !idBeforeLogin {
		if err := sendID(client); err != nil {
			return err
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

func dialIMAP(cfg Config) (*imapclient.Client, error) {
	addr := net.JoinHostPort(cfg.IMAPHost, strconv.Itoa(portOf(cfg.IMAPPort, 993)))
	options := &imapclient.Options{
		Dialer:    &net.Dialer{Timeout: ProbeTimeout},
		TLSConfig: &tls.Config{ServerName: cfg.IMAPHost, MinVersion: tls.VersionTLS12},
	}
	switch strings.ToLower(cfg.IMAPSecurity) {
	case "starttls":
		return imapclient.DialStartTLS(addr, options)
	case "none":
		return imapclient.DialInsecure(addr, options)
	default:
		return imapclient.DialTLS(addr, options)
	}
}
