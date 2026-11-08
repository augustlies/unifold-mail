package autodiscover

import (
	"context"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"
)

const (
	// ispdbBaseURL is Mozilla Thunderbird's public configuration database.
	ispdbBaseURL = "https://autoconfig.thunderbird.net/v1.1/"

	// maxISPDBBytes caps the response body; real records are a few KB.
	maxISPDBBytes = 512 << 10

	defaultISPDBTimeout = 3 * time.Second
)

// ErrNotFound means ISPDB has no record for the domain (HTTP 404 or a
// document without an IMAP server). Callers move on to Level 3.
var ErrNotFound = errors.New("autodiscover: no ispdb record")

// ISPDBClient queries the Thunderbird ISPDB.
type ISPDBClient struct {
	baseURL string
	http    *http.Client
}

// NewISPDBClient builds a client. A nil HTTP client gets a 3s timeout.
func NewISPDBClient(hc *http.Client) *ISPDBClient {
	if hc == nil {
		hc = &http.Client{Timeout: defaultISPDBTimeout}
	}
	return &ISPDBClient{baseURL: ispdbBaseURL, http: hc}
}

// ispdbConfig is the subset of <clientConfig> Unifold needs.
type ispdbConfig struct {
	Provider struct {
		ID          string        `xml:"id,attr"`
		DisplayName string        `xml:"displayName"`
		Incoming    []ispdbServer `xml:"incomingServer"`
		Outgoing    []ispdbServer `xml:"outgoingServer"`
	} `xml:"emailProvider"`
}

type ispdbServer struct {
	Type     string `xml:"type,attr"`
	Hostname string `xml:"hostname"`
	Port     int    `xml:"port"`
	Socket   string `xml:"socketType"`
	Username string `xml:"username"`
}

// Lookup fetches and parses https://autoconfig.thunderbird.net/v1.1/<domain>.
// The returned provider is bound to email (usernames expand %EMAILADDRESS%).
func (c *ISPDBClient) Lookup(ctx context.Context, local, email, domain string) (Provider, error) {
	url := strings.TrimSuffix(c.baseURL, "/") + "/" + domain
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return Provider{}, fmt.Errorf("autodiscover: build ispdb request: %w", err)
	}
	req.Header.Set("Accept", "application/xml, text/xml")

	resp, err := c.http.Do(req)
	if err != nil {
		return Provider{}, fmt.Errorf("autodiscover: ispdb request: %w", err)
	}
	defer func() { _ = resp.Body.Close() }()

	if resp.StatusCode == http.StatusNotFound {
		return Provider{}, ErrNotFound
	}
	if resp.StatusCode != http.StatusOK {
		return Provider{}, fmt.Errorf("autodiscover: ispdb returned status %d", resp.StatusCode)
	}

	var doc ispdbConfig
	if err := xml.NewDecoder(io.LimitReader(resp.Body, maxISPDBBytes)).Decode(&doc); err != nil {
		return Provider{}, fmt.Errorf("autodiscover: parse ispdb xml: %w", err)
	}

	in, ok := pickServer(doc.Provider.Incoming, "imap")
	if !ok {
		return Provider{}, ErrNotFound
	}
	out, hasSMTP := pickServer(doc.Provider.Outgoing, "smtp")

	p := Provider{
		Code: ProviderCustom,
		IMAP: Server{
			Host:     in.Hostname,
			Port:     orDefault(in.Port, 993),
			Security: securityFromSocketType(in.Socket),
			Username: expandUsername(in.Username, local, email, domain),
		},
		Guide: guideGeneric,
	}
	if hasSMTP {
		p.SMTP = Server{
			Host:     out.Hostname,
			Port:     orDefault(out.Port, 465),
			Security: securityFromSocketType(out.Socket),
			Username: expandUsername(out.Username, local, email, domain),
		}
	}
	p.Code = codeForHosts(p.IMAP.Host, p.SMTP.Host)
	return p, nil
}

// pickServer returns the first server of the requested type.
func pickServer(servers []ispdbServer, want string) (ispdbServer, bool) {
	for _, s := range servers {
		if strings.EqualFold(strings.TrimSpace(s.Type), want) && s.Hostname != "" {
			return s, true
		}
	}
	return ispdbServer{}, false
}

// expandUsername substitutes the ISPDB placeholders.
func expandUsername(tmpl, local, email, domain string) string {
	if strings.TrimSpace(tmpl) == "" {
		return email
	}
	return strings.NewReplacer(
		"%EMAILADDRESS%", email,
		"%EMAILLOCALPART%", local,
		"%EMAILDOMAIN%", domain,
	).Replace(tmpl)
}

// securityFromSocketType maps ISPDB socketType values to our enum.
func securityFromSocketType(socketType string) string {
	switch strings.ToUpper(strings.TrimSpace(socketType)) {
	case "SSL", "TLS":
		return SecurityTLS
	case "STARTTLS":
		return SecurityStartTLS
	case "PLAIN", "NONE":
		return SecurityNone
	default:
		return SecurityTLS
	}
}

func orDefault(v, def int) int {
	if v <= 0 {
		return def
	}
	return v
}
