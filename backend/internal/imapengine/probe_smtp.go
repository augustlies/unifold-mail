package imapengine

import (
	"crypto/tls"
	"encoding/base64"
	"errors"
	"fmt"
	"net"
	"net/textproto"
	"strconv"
	"strings"
	"time"
)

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
		upgraded, err := ttlsUpgrade(tp, conn, tlsConfig)
		if err != nil {
			return err
		}
		conn = upgraded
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

// ttlsUpgrade runs the STARTTLS handshake on an already open connection and
// returns the TLS connection every later command must use.
func ttlsUpgrade(tp *textproto.Conn, conn net.Conn, cfg *tls.Config) (net.Conn, error) {
	if err := tp.PrintfLine("STARTTLS"); err != nil {
		return nil, err
	}
	if _, _, err := tp.ReadResponse(220); err != nil {
		return nil, fmt.Errorf("imapengine: smtp STARTTLS rejected: %w", err)
	}
	tlsConn := tls.Client(conn, cfg)
	if err := tlsConn.Handshake(); err != nil {
		return nil, fmt.Errorf("imapengine: smtp STARTTLS handshake: %w", err)
	}
	return tlsConn, nil
}
