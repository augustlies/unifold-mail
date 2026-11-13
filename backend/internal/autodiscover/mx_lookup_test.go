package autodiscover

import (
	"context"
	"errors"
	"net"
	"testing"
)

type hostMockResolver struct {
	mx    map[string][]string
	hosts map[string][]string
}

func (m hostMockResolver) LookupMX(_ context.Context, name string) ([]*net.MX, error) {
	var out []*net.MX
	for _, h := range m.mx[name] {
		out = append(out, &net.MX{Host: h, Pref: 10})
	}
	return out, nil
}

func (m hostMockResolver) LookupHost(_ context.Context, host string) ([]string, error) {
	if addrs := m.hosts[host]; len(addrs) > 0 {
		return addrs, nil
	}
	return nil, errors.New("no such host")
}

func TestInferFromMXCloudflareForwarding(t *testing.T) {
	r := hostMockResolver{
		mx: map[string][]string{"example.dev": {"route1.mx.cloudflare.net.", "route2.mx.cloudflare.net."}},
	}
	p := InferFromMX(context.Background(), r, "example.dev")
	if p.IMAP.Host != "" || p.SMTP.Host != "" {
		t.Fatalf("expected empty hosts for cloudflare forwarding, got %+v", p)
	}
	if len(p.Guide.StepsZh) == 0 || p.Guide.StepsZh[0] != "该域名只做邮件转发，没有收件服务器" {
		t.Fatalf("unexpected guide: %+v", p.Guide)
	}
}

func TestInferFromMXUnresolvableGuessNotReturned(t *testing.T) {
	r := hostMockResolver{
		mx: map[string][]string{"unknown.example": {"mx.unknown.example."}},
	}
	p := InferFromMX(context.Background(), r, "unknown.example")
	if p.IMAP.Host != "" || p.SMTP.Host != "" {
		t.Fatalf("expected empty hosts when guess does not resolve, got %+v", p)
	}
	if len(p.Guide.StepsZh) == 0 || p.Guide.StepsZh[0] != "没找到，请手动填写" {
		t.Fatalf("unexpected guide: %+v", p.Guide)
	}
}

func TestInferFromMXResolvableGuessReturned(t *testing.T) {
	r := hostMockResolver{
		mx: map[string][]string{"mail.example": {"mx.mail.example."}},
		hosts: map[string][]string{
			"imap.mail.example": {"192.0.2.1"},
			"smtp.mail.example": {"192.0.2.2"},
		},
	}
	p := InferFromMX(context.Background(), r, "mail.example")
	if p.IMAP.Host != "imap.mail.example" || p.SMTP.Host != "smtp.mail.example" {
		t.Fatalf("expected guessed hosts, got %+v", p)
	}
}
