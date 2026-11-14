package imapengine

import (
	"context"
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

// diagnose maps a probe error to a stable code plus a bilingual hint and
// records the step it failed in. A spent ctx (the 20-second budget ran out or
// the caller went away) always reads as TIMEOUT, because closing the
// connection on cancel surfaces as a plain "closed" error.
func diagnose(ctx context.Context, err error, phase string) *Diagnosis {
	step := stepOf(err, phase)
	var netErr net.Error
	if ctx.Err() != nil || errors.Is(err, context.DeadlineExceeded) ||
		(errors.As(err, &netErr) && netErr.Timeout()) {
		return timeoutDiagnosis(step)
	}
	diagnosis := classify(err, phase)
	diagnosis.Step = step
	if label, ok := stepLabels[step]; ok {
		diagnosis.MessageZh += "（失败步骤：" + label[0] + "）"
		diagnosis.MessageEn += " (failed step: " + label[1] + ")"
	}
	return diagnosis
}

// stepOf returns the step recorded by atStep, or the phase's first step.
func stepOf(err error, phase string) string {
	var tagged *stepError
	if errors.As(err, &tagged) {
		return tagged.step
	}
	if phase == "smtp" {
		return StepSMTPConnect
	}
	return StepConnect
}

// detailOf is the Result.Detail text: only the step name and the error class,
// never the raw server or transport text.
func detailOf(d *Diagnosis) string {
	if d.Step == "" {
		return d.Code
	}
	return d.Step + ": " + d.Code
}

// classify maps a non-timeout error to its stable code.
func classify(err error, phase string) *Diagnosis {
	text := strings.ToLower(err.Error())
	switch {
	case isUnsafeLogin(err):
		return diagnosisFor(CodeNeteaseUnsafe)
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

// stepLabels names each probe step in both languages.
var stepLabels = map[string][2]string{
	StepDNS:         {"解析域名", "DNS lookup"},
	StepConnect:     {"连接服务器", "connect"},
	StepTLS:         {"TLS 握手", "TLS handshake"},
	StepGreeting:    {"等待服务器问候", "server greeting"},
	StepLogin:       {"登录", "login"},
	StepSMTPConnect: {"连接发信服务器", "SMTP connect"},
	StepSMTPAuth:    {"发信认证", "SMTP authentication"},
}

// stepTimeoutText is the bilingual TIMEOUT hint naming the step that stalled.
var stepTimeoutText = map[string][2]string{
	StepDNS: {"解析域名步骤超时：20 秒内没有解析出服务器地址，请检查服务器地址拼写与本机 DNS。",
		"Timed out at the DNS lookup step: the server name did not resolve within 20 seconds; check the host name and DNS."},
	StepConnect: {"连接服务器步骤超时：20 秒内没有连上服务器，请检查服务器地址、端口与防火墙。",
		"Timed out at the connect step: no connection to the server within 20 seconds; check the host, port and firewall."},
	StepTLS: {"TLS 握手步骤超时：服务器 20 秒内没有完成加密握手，请检查加密方式与端口是否匹配。",
		"Timed out at the TLS handshake step: the server did not finish the handshake within 20 seconds; check that the encryption mode matches the port."},
	StepGreeting: {"等待服务器问候步骤超时：服务器 20 秒内没有发出 IMAP 问候，请检查端口与加密方式，或稍后重试。",
		"Timed out at the greeting step: the server sent no IMAP greeting within 20 seconds; check the port and encryption mode, or retry later."},
	StepLogin: {"登录步骤超时：服务器 20 秒内没有回应登录请求，请确认邮箱已开启 IMAP/SMTP 服务、授权码正确。",
		"Timed out at the login step: the server did not answer within 20 seconds; make sure IMAP/SMTP is enabled for the mailbox and the app password is correct."},
	StepSMTPConnect: {"连接发信服务器步骤超时：SMTP 服务器 20 秒内没有回应，请检查发信服务器地址、端口与加密方式。",
		"Timed out at the SMTP connect step: the SMTP server did not answer within 20 seconds; check the outgoing host, port and encryption mode."},
	StepSMTPAuth: {"发信认证步骤超时：SMTP 服务器 20 秒内没有回应认证请求，请确认已开启 SMTP 服务、授权码正确。",
		"Timed out at the SMTP authentication step: the server did not answer within 20 seconds; make sure SMTP is enabled and the app password is correct."},
}

func timeoutDiagnosis(step string) *Diagnosis {
	diagnosis := diagnosisFor(CodeTimeout)
	diagnosis.Step = step
	if text, ok := stepTimeoutText[step]; ok {
		diagnosis.MessageZh, diagnosis.MessageEn = text[0], text[1]
	}
	return diagnosis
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
