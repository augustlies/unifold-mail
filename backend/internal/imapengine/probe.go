// Package imapengine will host Unifold's dual-connection IMAP engine in M2.
// For M1 it provides the add-mailbox connectivity probe: it logs in, performs
// NetEase's RFC 2971 ID handshake when needed, checks SMTP when the mailbox
// may send, and translates failures into bilingual diagnosis codes.
package imapengine

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"encoding/base64"
	"errors"
	"fmt"
	"net"
	"net/textproto"
	"strconv"
	"strings"
	"syscall"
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

// errSMTPAuth marks a rejected SMTP credential so the diagnosis can point at
// the app password instead of the network.
var errSMTPAuth = errors.New("imapengine: smtp authentication failed")

// probeSMTP greets the server, optionally upgrades with STARTTLS and
// authenticates with AUTH PLAIN.
func probeSMTP(cfg Config) error {
	host := cfg.SMTPHost
	addr := net.JoinHostPort(host, strconv.Itoa(portOf(cfg.SMTPPort, 465)))
	security := strings.ToLower(cfg.SMTPSecurity)
	tlsConfig := &tls.Config{ServerName: host, MinVersion: tls.VersionTLS12}
	dialer := &net.Dialer{Timeout: ProbeTimeout}

	var conn net.Conn
	var err error
	if security == "tls" || security == "" {
		conn, err = tls.DialWithDialer(dialer, "tcp", addr, tlsConfig)
	} else {
		conn, err = dialer.Dial("tcp", addr)
	}
	if err != nil {
		return err
	}

	tp := textproto.NewConn(conn)
	defer func() { _ = tp.Close() }()
	_ = conn.SetDeadline(time.Now().Add(ProbeTimeout))
	if _, _, err := tp.ReadResponse(220); err != nil {
		return fmt.Errorf("imapengine: smtp greeting: %w", err)
	}
	if err := smtpEhlo(tp); err != nil {
		return err
	}
	if security == "starttls" {
		if err := ttlsUpgrade(tp, conn, tlsConfig); err != nil {
			return err
		}
		tp = textproto.NewConn(conn)
		_ = conn.SetDeadline(time.Now().Add(ProbeTimeout))
		if err := smtpEhlo(tp); err != nil {
			return err
		}
	}

	payload := base64.StdEncoding.EncodeToString(
		[]byte("\x00" + usernameOf(cfg) + "\x00" + cfg.Credential))
	if err := tp.PrintfLine("AUTH PLAIN %s", payload); err != nil {
		return err
	}
	code, message, err := tp.ReadResponse(0)
	if err != nil {
		return err
	}
	switch code {
	case 235:
		return tp.PrintfLine("QUIT")
	case 535, 534:
		return fmt.Errorf("%w: %d %s", errSMTPAuth, code, message)
	default:
		return fmt.Errorf("imapengine: smtp auth: %d %s", code, message)
	}
}

func smtpEhlo(tp *textproto.Conn) error {
	if err := tp.PrintfLine("EHLO unifold.local"); err != nil {
		return err
	}
	if code, message, err := tp.ReadResponse(250); err != nil {
		return fmt.Errorf("imapengine: smtp EHLO: %d %s: %w", code, message, err)
	}
	return nil
}

// ttlsUpgrade runs the STARTTLS handshake on an already open connection.
func ttlsUpgrade(tp *textproto.Conn, conn net.Conn, cfg *tls.Config) error {
	if err := tp.PrintfLine("STARTTLS"); err != nil {
		return err
	}
	if _, _, err := tp.ReadResponse(220); err != nil {
		return fmt.Errorf("imapengine: smtp STARTTLS rejected: %w", err)
	}
	tlsConn := tls.Client(conn, cfg)
	if err := tlsConn.Handshake(); err != nil {
		return fmt.Errorf("imapengine: smtp STARTTLS handshake: %w", err)
	}
	return nil
}

func isUnsafeLogin(err error) bool {
	return strings.Contains(strings.ToLower(err.Error()), "unsafe login")
}

// diagnose maps a transport or protocol error to a stable code plus a
// bilingual hint. The error text itself never contains the credential.
func diagnose(err error, phase string) *Diagnosis {
	text := strings.ToLower(err.Error())
	var netErr net.Error
	switch {
	case isUnsafeLogin(err):
		return diagnosisFor(CodeNeteaseUnsafe)
	case errors.As(err, &netErr) && netErr.Timeout():
		return diagnosisFor(CodeTimeout)
	case errors.Is(err, syscall.ECONNREFUSED):
		return diagnosisFor(CodeConnectionRefus)
	case isHostNotFound(err):
		return diagnosisFor(CodeHostNotFound)
	case isTLSError(err) || strings.Contains(text, "tls:") || strings.Contains(text, "x509:"):
		return diagnosisFor(CodeTLSHandshake)
	case errors.Is(err, errSMTPAuth):
		return diagnosisFor(CodeSMTPAuthFailed)
	case errors.As(err, new(*imap.Error)):
		if phase == "imap" {
			return diagnosisFor(CodeAuthFailed)
		}
		return diagnosisFor(CodeIMAPError)
	case phase == "smtp":
		return diagnosisFor(CodeSMTPError)
	default:
		return diagnosisFor(CodeIMAPError)
	}
}

func isHostNotFound(err error) bool {
	var dnsErr *net.DNSError
	return errors.As(err, &dnsErr) && dnsErr.IsNotFound
}

func isTLSError(err error) bool {
	var recordErr tls.RecordHeaderError
	var authorityErr x509.UnknownAuthorityError
	return errors.As(err, &recordErr) || errors.As(err, &authorityErr) ||
		errors.Is(err, x509.ErrUnsupportedAlgorithm)
}

// diagnosisText is the bilingual hint for every stable code.
var diagnosisText = map[string][2]string{
	CodeInvalidConfig:   {"缺少 IMAP 服务器地址或授权码。", "The IMAP host and the app password are required."},
	CodeAuthFailed:      {"认证失败：请填写邮箱授权码或应用专用密码，而不是网页登录密码。", "Authentication failed: use the app password / authorization code, not the web password."},
	CodeNeteaseUnsafe:   {"网易邮箱判定为不安全登录，请确认已开启 IMAP 并在设置中生成授权码。", "NetEase rejected the login as unsafe; enable IMAP and create an authorization code."},
	CodeTLSHandshake:    {"TLS 握手失败，请检查加密方式与端口，或更换为受信任的证书。", "TLS handshake failed: check the encryption mode, port and certificate."},
	CodeTimeout:         {"连接超时，请检查服务器地址、端口与网络。", "The connection timed out; check the host, port and network."},
	CodeConnectionRefus: {"服务器拒绝连接，请检查端口与防火墙。", "The server refused the connection; check the port and firewall."},
	CodeHostNotFound:    {"找不到服务器域名，请检查地址拼写。", "The server hostname could not be resolved."},
	CodeSMTPAuthFailed:  {"发信认证失败：SMTP 也需要同一份授权码，或该账号未开启 SMTP。", "SMTP authentication failed: use the same app password and enable SMTP."},
	CodeSMTPError:       {"SMTP 连通性检查失败，请检查发信服务器配置。", "The SMTP check failed; review the outgoing server settings."},
	CodeIMAPError:       {"IMAP 连接失败，请检查服务器配置与授权码。", "The IMAP check failed; review the server settings and app password."},
}

func diagnosisFor(code string) *Diagnosis {
	text, ok := diagnosisText[code]
	if !ok {
		code, text = CodeIMAPError, diagnosisText[CodeIMAPError]
	}
	return &Diagnosis{Code: code, MessageZh: text[0], MessageEn: text[1]}
}

func usernameOf(cfg Config) string {
	if cfg.IMAPUsername != "" {
		return cfg.IMAPUsername
	}
	return cfg.EmailAddress
}

func portOf(port, fallback int) int {
	if port > 0 {
		return port
	}
	return fallback
}
