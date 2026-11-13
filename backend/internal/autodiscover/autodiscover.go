// Package autodiscover resolves IMAP/SMTP settings for an email address with
// the three-level engine described in docs/BLUEPRINT.md §2.7 (D-14):
//
//  1. built-in provider table (providers.go);
//  2. Mozilla Thunderbird ISPDB (ispdb.go);
//  3. DNS MX record inference for school/company mailboxes (mx_lookup.go).
//
// Discovery runs before an account exists and therefore never needs a
// credential. Every network level is bounded by DiscoveryTimeout, and both the
// HTTP client and the MX resolver are injectable so tests stay hermetic.
package autodiscover

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"time"
)

// Sources reported in Config.Source, in the order the engine tries them.
const (
	SourceBuiltin = "builtin"
	SourceISPDB   = "ispdb"
	SourceMX      = "mx"
	SourceGuess   = "guess"
)

// DiscoveryTimeout bounds each network level independently.
const DiscoveryTimeout = 3 * time.Second

// ErrInvalidEmail is returned when the input is not a usable address.
var ErrInvalidEmail = errors.New("autodiscover: invalid email address")

// Server is one side (IMAP or SMTP) of a mailbox configuration.
type Server struct {
	Host     string `json:"host"`
	Port     int    `json:"port"`
	Security string `json:"security"` // tls | starttls | none
	Username string `json:"username"`
}

// Guide is the bilingual "how to enable IMAP and get an app password" text
// shown by the add-account wizard.
type Guide struct {
	TitleZh string   `json:"title_zh"`
	StepsZh []string `json:"steps_zh"`
	TitleEn string   `json:"title_en"`
	StepsEn []string `json:"steps_en"`
}

// Provider is one resolved server preset, independent of a specific address.
type Provider struct {
	Code       string
	IMAP       Server
	SMTP       Server
	SendIMAPID bool // RFC 2971 ID after login (NetEase requires it)
	Guide      Guide
}

// Config is the discovery result returned to the API layer.
type Config struct {
	EmailAddress string `json:"email_address"`
	Domain       string `json:"domain"`
	ProviderCode string `json:"provider_code"`
	Source       string `json:"source"`
	IMAP         Server `json:"imap"`
	SMTP         Server `json:"smtp"`
	SendIMAPID   bool   `json:"send_imap_id"`
	Guide        Guide  `json:"guide"`
}

// Service is the three-level discovery engine.
type Service struct {
	ispdb    *ISPDBClient
	resolver MXResolver
}

// New builds a Service. A nil HTTP client gets the 3s default and a nil
// resolver falls back to the system DNS resolver.
func New(httpClient *http.Client, resolver MXResolver) *Service {
	if resolver == nil {
		resolver = netResolver{}
	}
	return &Service{ispdb: NewISPDBClient(httpClient), resolver: resolver}
}

// Discover resolves the configuration for email. Only a malformed address is
// reported as an error: an ISPDB failure or an empty MX answer degrades to the
// next level, and unrecognised MX records fall back to imap./smtp. guesses
// (reported as SourceGuess).
func (s *Service) Discover(ctx context.Context, email string) (*Config, error) {
	email = strings.TrimSpace(email)
	local, domain, err := SplitEmail(email)
	if err != nil {
		return nil, err
	}

	if p, ok := LookupProvider(domain); ok {
		return p.config(email, domain, SourceBuiltin), nil
	}

	ispdbCtx, cancel := context.WithTimeout(ctx, DiscoveryTimeout)
	p, err := s.ispdb.Lookup(ispdbCtx, local, email, domain)
	cancel()
	if err == nil {
		return p.config(email, domain, SourceISPDB), nil
	}
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}

	mxCtx, cancel := context.WithTimeout(ctx, DiscoveryTimeout)
	defer cancel()
	p = InferFromMX(mxCtx, s.resolver, domain)
	source := SourceGuess
	if p.Code != ProviderCustom {
		source = SourceMX
	}
	return p.config(email, domain, source), nil
}

// config binds a provider preset to a concrete address.
func (p Provider) config(email, domain, source string) *Config {
	imap, smtp := p.IMAP, p.SMTP
	if imap.Username == "" {
		imap.Username = email
	}
	if smtp.Username == "" {
		smtp.Username = email
	}
	if imap.Security == "" {
		imap.Security = SecurityTLS
	}
	if smtp.Security == "" {
		smtp.Security = SecurityTLS
	}
	return &Config{
		EmailAddress: email,
		Domain:       domain,
		ProviderCode: p.Code,
		Source:       source,
		IMAP:         imap,
		SMTP:         smtp,
		SendIMAPID:   p.SendIMAPID,
		Guide:        p.Guide,
	}
}

// SplitEmail returns the local part and the normalized domain of email.
func SplitEmail(email string) (local, domain string, err error) {
	if email == "" || strings.ContainsAny(email, " \t\r\n") {
		return "", "", ErrInvalidEmail
	}
	at := strings.LastIndex(email, "@")
	if at <= 0 || at == len(email)-1 {
		return "", "", ErrInvalidEmail
	}
	local = email[:at]
	domain = NormalizeDomain(email[at+1:])
	if local == "" || strings.Contains(domain, "@") || !strings.Contains(domain, ".") {
		return "", "", ErrInvalidEmail
	}
	return local, domain, nil
}

// NormalizeDomain lowercases a domain and drops the trailing root dot.
func NormalizeDomain(domain string) string {
	return strings.TrimSuffix(strings.ToLower(strings.TrimSpace(domain)), ".")
}
