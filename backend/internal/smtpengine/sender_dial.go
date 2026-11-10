package smtpengine

import (
	"context"
	"crypto/tls"
	"fmt"
	"strings"

	"github.com/wneessen/go-mail"

	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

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
