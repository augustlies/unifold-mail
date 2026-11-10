package imapengine

import (
	"crypto/tls"
	"crypto/x509"
	"errors"
	"net"
	"strings"
	"syscall"

	"github.com/emersion/go-imap/v2"
)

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
