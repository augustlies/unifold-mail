package imapengine

import (
	"context"
	"crypto/tls"
	"encoding/base64"
	"errors"
	"fmt"
	"net"
	"net/textproto"
	"strconv"
	"strings"
)

// errSMTPAuth marks a rejected SMTP credential so the diagnosis can point at
// the app password instead of the network.
var errSMTPAuth = errors.New("imapengine: smtp authentication failed")

// probeSMTP greets the server, optionally upgrades with STARTTLS and
// authenticates with AUTH PLAIN. The connection lives no longer than ctx; the
// greeting, EHLO and STARTTLS are the smtp_connect step, AUTH is smtp_auth.
func probeSMTP(ctx context.Context, cfg Config) error {
	host := cfg.SMTPHost
	addr := net.JoinHostPort(host, strconv.Itoa(portOf(cfg.SMTPPort, 465)))
	security := strings.ToLower(cfg.SMTPSecurity)
	tlsConfig := &tls.Config{ServerName: host, MinVersion: tls.VersionTLS12}
	dialer := &net.Dialer{}

	var conn net.Conn
	var err error
	if security == "tls" || security == "" {
		conn, err = (&tls.Dialer{NetDialer: dialer, Config: tlsConfig}).DialContext(ctx, "tcp", addr)
	} else {
		conn, err = dialer.DialContext(ctx, "tcp", addr)
	}
	if err != nil {
		return atStep(StepSMTPConnect, err)
	}
	unhook := closeOnCancel(ctx, conn)
	defer unhook()

	tp := textproto.NewConn(conn)
	defer func() { _ = tp.Close() }()
	setCtxDeadline(ctx, conn)
	if _, _, err := tp.ReadResponse(220); err != nil {
		return atStep(StepSMTPConnect, fmt.Errorf("imapengine: smtp greeting: %w", err))
	}
	if err := smtpEhlo(tp); err != nil {
		return atStep(StepSMTPConnect, err)
	}
	if security == "starttls" {
		upgraded, err := ttlsUpgrade(tp, conn, tlsConfig)
		if err != nil {
			return atStep(StepSMTPConnect, err)
		}
		// Closing the TLS connection also closes the raw one under it.
		unhook()
		conn = upgraded
		unhook = closeOnCancel(ctx, conn)
		tp = textproto.NewConn(conn)
		setCtxDeadline(ctx, conn)
		if err := smtpEhlo(tp); err != nil {
			return atStep(StepSMTPConnect, err)
		}
	}

	// The payload carries the credential: it only goes on the wire, never
	// into an error or log line.
	payload := base64.StdEncoding.EncodeToString(
		[]byte("\x00" + usernameOf(cfg) + "\x00" + cfg.Credential))
	if err := tp.PrintfLine("AUTH PLAIN %s", payload); err != nil {
		return atStep(StepSMTPAuth, err)
	}
	code, message, err := tp.ReadResponse(0)
	if err != nil {
		return atStep(StepSMTPAuth, err)
	}
	switch code {
	case 235:
		_ = tp.PrintfLine("QUIT")
		return nil
	case 535, 534:
		return atStep(StepSMTPAuth, fmt.Errorf("%w: %d %s", errSMTPAuth, code, message))
	default:
		return atStep(StepSMTPAuth, fmt.Errorf("imapengine: smtp auth: %d %s", code, message))
	}
}

// setCtxDeadline bounds every read and write on conn by ctx's deadline.
func setCtxDeadline(ctx context.Context, conn net.Conn) {
	if deadline, ok := ctx.Deadline(); ok {
		_ = conn.SetDeadline(deadline)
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
