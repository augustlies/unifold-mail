// Package mailoauth holds Gmail/Microsoft OAuth2 settings and the token JSON
// sealed into email_accounts. Leaf package: api and the engines import it.
package mailoauth

import (
	"errors"
	"net/url"
	"strings"

	"golang.org/x/oauth2"

	"github.com/unifold-project/unifold/backend/internal/autodiscover"
)

// Provider names an OAuth2 mail provider.
type Provider string

const (
	ProviderGoogle    Provider = "google"
	ProviderMicrosoft Provider = "microsoft"
)

// Environment variables read by LoadProvidersFromEnv.
const (
	EnvPublicURL             = "UNIFOLD_PUBLIC_URL"
	EnvGoogleClientID        = "UNIFOLD_OAUTH_GOOGLE_CLIENT_ID"
	EnvGoogleClientSecret    = "UNIFOLD_OAUTH_GOOGLE_CLIENT_SECRET"
	EnvMicrosoftClientID     = "UNIFOLD_OAUTH_MICROSOFT_CLIENT_ID"
	EnvMicrosoftClientSecret = "UNIFOLD_OAUTH_MICROSOFT_CLIENT_SECRET"
	EnvMicrosoftTenant       = "UNIFOLD_OAUTH_MICROSOFT_TENANT"
)

// DefaultMicrosoftTenant is used when UNIFOLD_OAUTH_MICROSOFT_TENANT is empty.
const DefaultMicrosoftTenant = "common"

// CallbackPath is appended to PublicURL to form the redirect URL.
const CallbackPath = "/api/v1/accounts/oauth2/callback"

// Scopes requested from each provider.
var (
	GoogleScopes    = []string{"https://mail.google.com/"}
	MicrosoftScopes = []string{
		"https://outlook.office.com/IMAP.AccessAsUser.All",
		"https://outlook.office.com/SMTP.Send",
		"offline_access",
	}
)

// Google endpoints, same values as golang.org/x/oauth2/google.Endpoint.
const (
	googleAuthURL  = "https://accounts.google.com/o/oauth2/auth"
	googleTokenURL = "https://oauth2.googleapis.com/token"
)

// ErrProviderDisabled: provider unknown or missing client id / public URL.
var ErrProviderDisabled = errors.New("mailoauth: provider not enabled")

// ClientCredentials is one provider's registered OAuth2 client.
type ClientCredentials struct {
	ClientID     string
	ClientSecret string
}

// Providers is the OAuth2 configuration loaded from the environment.
type Providers struct {
	PublicURL       string
	Google          ClientCredentials
	Microsoft       ClientCredentials
	MicrosoftTenant string
}

// LoadProvidersFromEnv reads the settings via getenv (normally os.Getenv);
// values are trimmed and a trailing "/" on the public URL is dropped.
func LoadProvidersFromEnv(getenv func(string) string) *Providers {
	get := func(k string) string { return strings.TrimSpace(getenv(k)) }
	p := &Providers{
		PublicURL:       strings.TrimRight(get(EnvPublicURL), "/"),
		Google:          ClientCredentials{get(EnvGoogleClientID), get(EnvGoogleClientSecret)},
		Microsoft:       ClientCredentials{get(EnvMicrosoftClientID), get(EnvMicrosoftClientSecret)},
		MicrosoftTenant: get(EnvMicrosoftTenant),
	}
	if p.MicrosoftTenant == "" {
		p.MicrosoftTenant = DefaultMicrosoftTenant
	}
	return p
}

// Enabled lists providers with both client id and public URL set, in order
// google, microsoft. A nil receiver enables nothing.
func (p *Providers) Enabled() []Provider {
	out := []Provider{}
	for _, prov := range []Provider{ProviderGoogle, ProviderMicrosoft} {
		if p.enabled(prov) {
			out = append(out, prov)
		}
	}
	return out
}

func (p *Providers) enabled(prov Provider) bool {
	if p == nil || p.PublicURL == "" {
		return false
	}
	return (prov == ProviderGoogle && p.Google.ClientID != "") ||
		(prov == ProviderMicrosoft && p.Microsoft.ClientID != "")
}

// OAuth2Config builds the oauth2.Config for an enabled provider.
func (p *Providers) OAuth2Config(prov Provider) (*oauth2.Config, error) {
	if !p.enabled(prov) {
		return nil, ErrProviderDisabled
	}
	redirect := p.PublicURL + CallbackPath
	if prov == ProviderGoogle {
		return &oauth2.Config{
			ClientID:     p.Google.ClientID,
			ClientSecret: p.Google.ClientSecret,
			Endpoint: oauth2.Endpoint{
				AuthURL:   googleAuthURL,
				TokenURL:  googleTokenURL,
				AuthStyle: oauth2.AuthStyleInParams,
			},
			RedirectURL: redirect,
			Scopes:      append([]string(nil), GoogleScopes...),
		}, nil
	}
	tenant := p.MicrosoftTenant
	if tenant == "" {
		tenant = DefaultMicrosoftTenant
	}
	base := "https://login.microsoftonline.com/" + url.PathEscape(tenant) + "/oauth2/v2.0/"
	return &oauth2.Config{
		ClientID:     p.Microsoft.ClientID,
		ClientSecret: p.Microsoft.ClientSecret,
		Endpoint: oauth2.Endpoint{
			AuthURL:   base + "authorize",
			TokenURL:  base + "token",
			AuthStyle: oauth2.AuthStyleInParams,
		},
		RedirectURL: redirect,
		Scopes:      append([]string(nil), MicrosoftScopes...),
	}, nil
}

// ProviderForEmail maps a consumer mail domain (case-insensitive) to its provider.
func ProviderForEmail(email string) (Provider, bool) {
	at := strings.LastIndex(email, "@")
	if at < 0 || at == len(email)-1 {
		return "", false
	}
	switch strings.ToLower(strings.TrimSpace(email[at+1:])) {
	case "gmail.com", "googlemail.com":
		return ProviderGoogle, true
	case "outlook.com", "hotmail.com", "live.com", "msn.com":
		return ProviderMicrosoft, true
	}
	return "", false
}

// ServerEndpoint is one IMAP or SMTP server; Security uses the column values
// "tls" (implicit TLS) or "starttls".
type ServerEndpoint struct {
	Host     string
	Port     int
	Security string
}

// MailServers returns the fixed IMAP and SMTP servers for a provider.
func MailServers(prov Provider) (imap, smtp ServerEndpoint, ok bool) {
	switch prov {
	case ProviderGoogle:
		return ServerEndpoint{"imap.gmail.com", 993, autodiscover.SecurityTLS},
			ServerEndpoint{"smtp.gmail.com", 465, autodiscover.SecurityTLS}, true
	case ProviderMicrosoft:
		return ServerEndpoint{"outlook.office365.com", 993, autodiscover.SecurityTLS},
			ServerEndpoint{"smtp.office365.com", 587, autodiscover.SecurityStartTLS}, true
	}
	return ServerEndpoint{}, ServerEndpoint{}, false
}
