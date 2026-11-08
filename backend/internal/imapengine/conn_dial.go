package imapengine

import (
	"context"
	"crypto/tls"
	"mime"
	"net"
	"strconv"
	"strings"

	"github.com/emersion/go-imap/v2"
	"github.com/emersion/go-imap/v2/imapclient"
)

// dialAccount opens, identifies and logs in one IMAP connection. NetEase
// mailboxes need the RFC 2971 ID handshake, which is sent before LOGIN when
// SendIMAPID is set. onMail receives the unsolicited mailbox updates the IDLE
// slot relies on; it may be nil.
func dialAccount(ctx context.Context, cfg AccountConnConfig, onMail func()) (*imapclient.Client, error) {
	addr := net.JoinHostPort(cfg.IMAPHost, strconv.Itoa(portOf(cfg.IMAPPort, 993)))
	options := &imapclient.Options{
		Dialer:      &net.Dialer{Timeout: DialTimeout},
		TLSConfig:   &tls.Config{ServerName: cfg.IMAPHost, MinVersion: tls.VersionTLS12},
		WordDecoder: &mime.WordDecoder{CharsetReader: charsetReader},
	}
	if onMail != nil {
		// The handler runs on the client's read goroutine, so it only signals.
		options.UnilateralDataHandler = &imapclient.UnilateralDataHandler{
			Mailbox: func(data *imapclient.UnilateralDataMailbox) {
				if data != nil && data.NumMessages != nil {
					onMail()
				}
			},
			Expunge: func(uint32) { onMail() },
		}
	}
	var client *imapclient.Client
	var err error
	switch strings.ToLower(cfg.IMAPSecurity) {
	case "starttls":
		client, err = imapclient.DialStartTLS(addr, options)
	case "none":
		client, err = imapclient.DialInsecure(addr, options)
	default:
		client, err = imapclient.DialTLS(addr, options)
	}
	if err != nil {
		return nil, err
	}
	if err := ctx.Err(); err != nil {
		_ = client.Close()
		return nil, err
	}
	if cfg.SendIMAPID {
		if _, err := client.ID(&imap.IDData{
			Name: "Unifold", Version: "1.0.0", Vendor: "UnifoldProject",
			Address: "support@unifold.local",
		}).Wait(); err != nil {
			_ = client.Close()
			return nil, err
		}
	}
	if err := client.Login(usernameOfConn(cfg), cfg.Credential).Wait(); err != nil {
		_ = client.Close()
		return nil, err
	}
	return client, nil
}

func usernameOfConn(cfg AccountConnConfig) string {
	if cfg.IMAPUsername != "" {
		return cfg.IMAPUsername
	}
	return cfg.EmailAddress
}
