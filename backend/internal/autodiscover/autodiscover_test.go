package autodiscover

import (
	"context"
	"errors"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"testing"
)

const ispdbXML = `<?xml version="1.0" encoding="UTF-8"?>
<clientConfig version="1.1">
  <emailProvider id="example.org">
    <domain>example.org</domain>
    <displayName>Example Mail</displayName>
    <incomingServer type="imap">
      <hostname>imap.example.org</hostname>
      <port>993</port>
      <socketType>SSL</socketType>
      <username>%EMAILADDRESS%</username>
      <authentication>password-cleartext</authentication>
    </incomingServer>
    <outgoingServer type="smtp">
      <hostname>smtp.example.org</hostname>
      <port>587</port>
      <socketType>STARTTLS</socketType>
      <username>%EMAILLOCALPART%</username>
      <authentication>password-cleartext</authentication>
    </outgoingServer>
  </emailProvider>
</clientConfig>`

type mockResolver struct {
	hosts map[string][]string
	err   error
}

func (m mockResolver) LookupMX(_ context.Context, name string) ([]*net.MX, error) {
	if m.err != nil {
		return nil, m.err
	}
	out := make([]*net.MX, 0, len(m.hosts[name]))
	for _, h := range m.hosts[name] {
		out = append(out, &net.MX{Host: h, Pref: 10})
	}
	return out, nil
}

func newISPDBClientFor(t *testing.T, handler http.HandlerFunc) *ISPDBClient {
	t.Helper()
	srv := httptest.NewServer(handler)
	t.Cleanup(srv.Close)
	c := NewISPDBClient(srv.Client())
	c.baseURL = srv.URL + "/v1.1/"
	return c
}

func newTestService(t *testing.T, handler http.HandlerFunc, resolver MXResolver) *Service {
	t.Helper()
	srv := httptest.NewServer(handler)
	t.Cleanup(srv.Close)
	svc := New(srv.Client(), resolver)
	svc.ispdb.baseURL = srv.URL + "/v1.1/"
	return svc
}

func TestBuiltinProviders(t *testing.T) {
	domains := []string{
		"163.com", "126.com", "yeah.net", "188.com",
		"qq.com", "vip.qq.com", "foxmail.com",
		"gmail.com", "outlook.com", "hotmail.com", "live.com",
		"icloud.com", "me.com", "aliyun.com", "sina.com",
		"sohu.com", "139.com", "189.cn",
	}
	for _, domain := range domains {
		p, ok := LookupProvider(domain)
		if !ok {
			t.Fatalf("builtin provider missing for %s", domain)
		}
		if p.Code == "" {
			t.Errorf("%s: empty provider code", domain)
		}
		if p.IMAP.Host == "" || p.IMAP.Port == 0 || p.IMAP.Security == "" {
			t.Errorf("%s: incomplete IMAP server: %+v", domain, p.IMAP)
		}
		if p.SMTP.Host == "" || p.SMTP.Port == 0 || p.SMTP.Security == "" {
			t.Errorf("%s: incomplete SMTP server: %+v", domain, p.SMTP)
		}
		if len(p.Guide.StepsZh) == 0 || len(p.Guide.StepsEn) == 0 {
			t.Errorf("%s: guide must be bilingual", domain)
		}
	}

	for _, domain := range []string{"163.com", "126.com", "yeah.net", "188.com"} {
		p, _ := LookupProvider(domain)
		if !p.SendIMAPID {
			t.Errorf("%s: NetEase domains must send RFC 2971 ID", domain)
		}
	}
	if p, _ := LookupProvider("qq.com"); p.SendIMAPID {
		t.Error("qq.com must not require IMAP ID")
	}
}

func TestLookupProviderNormalizesDomain(t *testing.T) {
	for _, in := range []string{"163.com", "163.COM", " 163.Com. ", "163.com."} {
		if _, ok := LookupProvider(in); !ok {
			t.Errorf("LookupProvider(%q) = not found", in)
		}
	}
	if _, ok := LookupProvider("not-a-provider.example"); ok {
		t.Error("unknown domain must not resolve from the builtin table")
	}
}

func TestSplitEmail(t *testing.T) {
	local, domain, err := SplitEmail("zhang.san+tag@SCHOOL.example.edu.cn.")
	if err != nil {
		t.Fatalf("SplitEmail returned error: %v", err)
	}
	if local != "zhang.san+tag" || domain != "ecut.edu.cn" {
		t.Fatalf("got local=%q domain=%q", local, domain)
	}
	for _, bad := range []string{"", "zhangsan", "@example.com", "zhangsan@", "zhang san@example.com", "a@localhost"} {
		if _, _, err := SplitEmail(bad); !errors.Is(err, ErrInvalidEmail) {
			t.Errorf("SplitEmail(%q) error = %v, want ErrInvalidEmail", bad, err)
		}
	}
}

func TestDiscoverBuiltin(t *testing.T) {
	cfg, err := New(nil, nil).Discover(context.Background(), "zhangsan@163.com")
	if err != nil {
		t.Fatalf("Discover: %v", err)
	}
	if cfg.Source != SourceBuiltin || cfg.ProviderCode != ProviderNetease {
		t.Fatalf("source=%q code=%q", cfg.Source, cfg.ProviderCode)
	}
	if cfg.IMAP.Host != "imap.163.com" || cfg.IMAP.Username != "zhangsan@163.com" {
		t.Fatalf("unexpected imap: %+v", cfg.IMAP)
	}
	if !cfg.SendIMAPID {
		t.Error("163.com must send IMAP ID")
	}
	if len(cfg.Guide.StepsZh) == 0 {
		t.Error("guide steps missing")
	}
}

func TestDiscoverInvalidEmail(t *testing.T) {
	if _, err := New(nil, nil).Discover(context.Background(), "not-an-email"); !errors.Is(err, ErrInvalidEmail) {
		t.Fatalf("err = %v, want ErrInvalidEmail", err)
	}
}

func TestISPDBLookup(t *testing.T) {
	c := newISPDBClientFor(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1.1/example.org" {
			t.Errorf("unexpected path %q", r.URL.Path)
			http.NotFound(w, r)
			return
		}
		_, _ = io.WriteString(w, ispdbXML)
	})

	p, err := c.Lookup(context.Background(), "zhangsan", "zhangsan@example.org", "example.org")
	if err != nil {
		t.Fatalf("Lookup: %v", err)
	}
	if p.IMAP.Host != "imap.example.org" || p.IMAP.Port != 993 || p.IMAP.Security != SecurityTLS {
		t.Fatalf("unexpected imap: %+v", p.IMAP)
	}
	if p.SMTP.Host != "smtp.example.org" || p.SMTP.Port != 587 || p.SMTP.Security != SecurityStartTLS {
		t.Fatalf("unexpected smtp: %+v", p.SMTP)
	}
	if p.IMAP.Username != "zhangsan@example.org" {
		t.Errorf("IMAP username = %q, want full address", p.IMAP.Username)
	}
	if p.SMTP.Username != "zhangsan" {
		t.Errorf("SMTP username = %q, want local part", p.SMTP.Username)
	}
	if p.Code != ProviderCustom {
		t.Errorf("code = %q, want custom", p.Code)
	}
}

func TestISPDBErrors(t *testing.T) {
	ctx := context.Background()
	t.Run("404", func(t *testing.T) {
		c := newISPDBClientFor(t, func(w http.ResponseWriter, r *http.Request) {
			http.NotFound(w, r)
		})
		if _, err := c.Lookup(ctx, "a", "a@example.org", "example.org"); !errors.Is(err, ErrNotFound) {
			t.Fatalf("err = %v, want ErrNotFound", err)
		}
	})
	t.Run("500", func(t *testing.T) {
		c := newISPDBClientFor(t, func(w http.ResponseWriter, r *http.Request) {
			w.WriteHeader(http.StatusInternalServerError)
		})
		if _, err := c.Lookup(ctx, "a", "a@example.org", "example.org"); err == nil || errors.Is(err, ErrNotFound) {
			t.Fatalf("err = %v, want a non-ErrNotFound failure", err)
		}
	})
	t.Run("malformed xml", func(t *testing.T) {
		c := newISPDBClientFor(t, func(w http.ResponseWriter, r *http.Request) {
			_, _ = io.WriteString(w, "<clientConfig><emailProvider>")
		})
		if _, err := c.Lookup(ctx, "a", "a@example.org", "example.org"); err == nil {
			t.Fatal("malformed XML must fail")
		}
	})
	t.Run("no imap server", func(t *testing.T) {
		c := newISPDBClientFor(t, func(w http.ResponseWriter, r *http.Request) {
			_, _ = io.WriteString(w, `<clientConfig><emailProvider><outgoingServer type="smtp"><hostname>smtp.example.org</hostname></outgoingServer></emailProvider></clientConfig>`)
		})
		if _, err := c.Lookup(ctx, "a", "a@example.org", "example.org"); !errors.Is(err, ErrNotFound) {
			t.Fatalf("err = %v, want ErrNotFound", err)
		}
	})
}

func TestDiscoverUsesISPDB(t *testing.T) {
	svc := newTestService(t, func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.WriteString(w, ispdbXML)
	}, mockResolver{err: errors.New("MX must not be queried")})

	cfg, err := svc.Discover(context.Background(), "lisi@example.org")
	if err != nil {
		t.Fatalf("Discover: %v", err)
	}
	if cfg.Source != SourceISPDB {
		t.Fatalf("source = %q, want ispdb", cfg.Source)
	}
	if cfg.IMAP.Host != "imap.example.org" || cfg.SMTP.Port != 587 {
		t.Fatalf("unexpected config: %+v", cfg)
	}
	if cfg.IMAP.Username != "lisi@example.org" {
		t.Errorf("username = %q", cfg.IMAP.Username)
	}
}

func TestDiscoverFallsBackToMX(t *testing.T) {
	svc := newTestService(t, func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusBadGateway)
	}, mockResolver{hosts: map[string][]string{
		"ecut.edu.cn": {"mxdomain.qq.com."},
	}})

	cfg, err := svc.Discover(context.Background(), "zhangsan@school.example.edu.cn")
	if err != nil {
		t.Fatalf("Discover: %v", err)
	}
	if cfg.Source != SourceMX || cfg.ProviderCode != ProviderTencentExmail {
		t.Fatalf("source=%q code=%q", cfg.Source, cfg.ProviderCode)
	}
	if cfg.IMAP.Host != "imap.exmail.qq.com" || cfg.SMTP.Host != "smtp.exmail.qq.com" {
		t.Fatalf("unexpected config: %+v", cfg)
	}
}

func TestInferFromMX(t *testing.T) {
	cases := []struct {
		name     string
		domain   string
		hosts    []string
		wantCode string
		wantIMAP string
		wantSMTP string
		wantPort int
		wantID   bool
	}{
		{"tencent qq", "ecut.edu.cn", []string{"mxdomain.qq.com."}, ProviderTencentExmail, "imap.exmail.qq.com", "smtp.exmail.qq.com", 465, false},
		{"tencent exmail", "corp.example", []string{"mx1.exmail.qq.com"}, ProviderTencentExmail, "imap.exmail.qq.com", "smtp.exmail.qq.com", 465, false},
		{"netease qiye", "school.edu.cn", []string{"mx1.qiye.163.com."}, ProviderNeteaseQiye, "imap.qiye.163.com", "smtp.qiye.163.com", 465, true},
		{"netease ym", "old.example", []string{"mx.ym.163.com"}, ProviderNeteaseQiye, "imap.qiye.163.com", "smtp.qiye.163.com", 465, true},
		{"aliyun hichina", "company.cn", []string{"mx1.mxhichina.com."}, ProviderAliyun, "imap.qiye.aliyun.com", "smtp.qiye.aliyun.com", 465, false},
		{"aliyun alimail", "company2.cn", []string{"mx.alimail.com"}, ProviderAliyun, "imap.qiye.aliyun.com", "smtp.qiye.aliyun.com", 465, false},
		{"google workspace", "startup.io", []string{"aspmx.l.google.com."}, ProviderGmail, "imap.gmail.com", "smtp.gmail.com", 465, false},
		{"microsoft 365", "enterprise.com", []string{"enterprise-com.mail.protection.outlook.com."}, ProviderOutlook, "outlook.office365.com", "smtp.office365.com", 587, false},
		{"self hosted", "selfhosted.example", []string{"mail.selfhosted.example."}, ProviderCustom, "", "", 0, false},
		{"no records", "empty.example", nil, ProviderCustom, "", "", 0, false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			r := mockResolver{hosts: map[string][]string{tc.domain: tc.hosts}}
			p := InferFromMX(context.Background(), r, tc.domain)
			if p.Code != tc.wantCode {
				t.Errorf("code = %q, want %q", p.Code, tc.wantCode)
			}
			if p.IMAP.Host != tc.wantIMAP || p.SMTP.Host != tc.wantSMTP {
				t.Errorf("hosts = %q/%q, want %q/%q", p.IMAP.Host, p.SMTP.Host, tc.wantIMAP, tc.wantSMTP)
			}
			if tc.wantIMAP != "" && (p.IMAP.Port != 993 || p.SMTP.Port != tc.wantPort) {
				t.Errorf("ports = %d/%d, want 993/%d", p.IMAP.Port, p.SMTP.Port, tc.wantPort)
			}
			if p.SendIMAPID != tc.wantID {
				t.Errorf("send_imap_id = %v, want %v", p.SendIMAPID, tc.wantID)
			}
			if len(p.Guide.StepsZh) == 0 {
				t.Error("guide steps missing")
			}
		})
	}
}

func TestInferFromMXLookupErrorFallsBack(t *testing.T) {
	p := InferFromMX(context.Background(), mockResolver{err: errors.New("dns down")}, "broken.example")
	if p.Code != ProviderCustom || p.IMAP.Host != "" || len(p.Guide.StepsZh) == 0 || p.Guide.StepsZh[0] != "没找到，请手动填写" {
		t.Fatalf("unexpected provider: %+v", p)
	}
}

func TestDiscoverGuessSource(t *testing.T) {
	svc := newTestService(t, func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusNotFound)
	}, hostMockResolver{
		mx: map[string][]string{
			"google.example": {"aspmx.l.google.com."},
			"guess.example":  {"mail.guess.example."},
			"cf.example":     {"route1.mx.cloudflare.net."},
		},
		hosts: map[string][]string{
			"imap.guess.example": {"192.0.2.1"},
			"smtp.guess.example": {"192.0.2.2"},
		},
	})
	if cfg, err := svc.Discover(context.Background(), "a@google.example"); err != nil || cfg.Source != SourceMX || cfg.ProviderCode != ProviderGmail {
		t.Fatalf("google mx: err=%v cfg=%+v", err, cfg)
	}
	if cfg, err := svc.Discover(context.Background(), "a@guess.example"); err != nil || cfg.Source != SourceGuess || cfg.IMAP.Host != "imap.guess.example" || cfg.SMTP.Host != "smtp.guess.example" {
		t.Fatalf("guess mx: err=%v cfg=%+v", err, cfg)
	}
	if cfg, err := svc.Discover(context.Background(), "a@cf.example"); err != nil || cfg.Source != SourceGuess || cfg.IMAP.Host != "" || len(cfg.Guide.StepsZh) == 0 {
		t.Fatalf("cf mx: err=%v cfg=%+v", err, cfg)
	}
}
