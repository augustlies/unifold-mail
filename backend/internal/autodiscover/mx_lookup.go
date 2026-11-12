package autodiscover

import (
	"context"
	"net"
	"strings"
)

// MXResolver is the DNS surface used by Level 3. It is an interface so tests
// can answer without touching the network.
type MXResolver interface {
	LookupMX(ctx context.Context, name string) ([]*net.MX, error)
}

// HostResolver is an optional DNS interface for verifying guessed hostnames.
type HostResolver interface {
	LookupHost(ctx context.Context, host string) ([]string, error)
}

// netResolver delegates to the process-wide DNS resolver.
type netResolver struct{}

func (netResolver) LookupMX(ctx context.Context, name string) ([]*net.MX, error) {
	return net.DefaultResolver.LookupMX(ctx, name)
}

func (netResolver) LookupHost(ctx context.Context, host string) ([]string, error) {
	return net.DefaultResolver.LookupHost(ctx, host)
}

// InferFromMX identifies the mail backend of a domain from its MX records and
// always returns a provider: when nothing matches (or the lookup fails) it
// guesses imap.<domain>:993 / smtp.<domain>:465 with provider_code "custom".
func InferFromMX(ctx context.Context, r MXResolver, domain string) Provider {
	domain = NormalizeDomain(domain)
	hosts := mxHosts(ctx, r, domain)

	switch {
	case containsAny(hosts, "exmail.qq.com", "mxdomain.qq.com"):
		return Provider{
			Code: ProviderTencentExmail, Guide: guideTencentExmail,
			IMAP: Server{Host: "imap.exmail.qq.com", Port: 993, Security: SecurityTLS},
			SMTP: Server{Host: "smtp.exmail.qq.com", Port: 465, Security: SecurityTLS},
		}
	case containsAny(hosts, "qiye.163.com", "ym.163.com"):
		return Provider{
			Code: ProviderNeteaseQiye, SendIMAPID: true, Guide: guideNeteaseQiye,
			IMAP: Server{Host: "imap.qiye.163.com", Port: 993, Security: SecurityTLS},
			SMTP: Server{Host: "smtp.qiye.163.com", Port: 465, Security: SecurityTLS},
		}
	case containsAny(hosts, "mxhichina.com", "alimail"):
		return Provider{
			Code: ProviderAliyun, Guide: guideAliyun,
			IMAP: Server{Host: "imap.qiye.aliyun.com", Port: 993, Security: SecurityTLS},
			SMTP: Server{Host: "smtp.qiye.aliyun.com", Port: 465, Security: SecurityTLS},
		}
	case containsAny(hosts, "google.com", "googlemail.com"):
		return Provider{
			Code: ProviderGmail, Guide: guideGmail,
			IMAP: Server{Host: "imap.gmail.com", Port: 993, Security: SecurityTLS},
			SMTP: Server{Host: "smtp.gmail.com", Port: 465, Security: SecurityTLS},
		}
	case containsAny(hosts, "outlook.com"):
		return Provider{
			Code: ProviderOutlook, Guide: guideOutlook,
			IMAP: Server{Host: "outlook.office365.com", Port: 993, Security: SecurityTLS},
			SMTP: Server{Host: "smtp.office365.com", Port: 587, Security: SecurityStartTLS},
		}
	case isCloudflareRouting(hosts):
		return Provider{
			Code: ProviderCustom,
			Guide: Guide{
				StepsZh: []string{"该域名只做邮件转发，没有收件服务器"},
				StepsEn: []string{"This domain only forwards email and has no incoming mail server."},
			},
		}
	}
	if hostResolvable(ctx, r, "imap."+domain) && hostResolvable(ctx, r, "smtp."+domain) {
		return fallbackProvider(domain)
	}
	return Provider{
		Code: ProviderCustom,
		Guide: Guide{
			StepsZh: []string{"没找到，请手动填写"},
			StepsEn: []string{"Not found, please enter manually."},
		},
	}
}

func isCloudflareRouting(hosts []string) bool {
	for _, h := range hosts {
		if strings.HasPrefix(h, "route") && strings.HasSuffix(h, ".mx.cloudflare.net") {
			return true
		}
	}
	return false
}

func hostResolvable(ctx context.Context, r MXResolver, host string) bool {
	hr, ok := r.(HostResolver)
	if !ok {
		return false
	}
	addrs, err := hr.LookupHost(ctx, host)
	return err == nil && len(addrs) > 0
}

// fallbackProvider is the last-resort guess for self-hosted mail servers.
func fallbackProvider(domain string) Provider {
	return Provider{
		Code: ProviderCustom, Guide: guideGeneric,
		IMAP: Server{Host: "imap." + domain, Port: 993, Security: SecurityTLS},
		SMTP: Server{Host: "smtp." + domain, Port: 465, Security: SecurityTLS},
	}
}

// mxHosts lowers and de-dots the MX hostnames, ignoring lookup errors.
func mxHosts(ctx context.Context, r MXResolver, domain string) []string {
	if r == nil {
		return nil
	}
	records, err := r.LookupMX(ctx, domain)
	if err != nil {
		return nil
	}
	hosts := make([]string, 0, len(records))
	for _, rec := range records {
		if rec == nil || rec.Host == "" {
			continue
		}
		hosts = append(hosts, strings.TrimSuffix(strings.ToLower(rec.Host), "."))
	}
	return hosts
}

// containsAny reports whether any hostname contains one of the fragments,
// matching the "MX 包含 ..." wording of docs/BLUEPRINT.md §2.7 (so a record
// like mx.alimail.com still identifies Alibaba Mail).
func containsAny(hosts []string, fragments ...string) bool {
	for _, h := range hosts {
		for _, fragment := range fragments {
			if strings.Contains(h, fragment) {
				return true
			}
		}
	}
	return false
}

// codeForHosts maps server hostnames (ISPDB results) back to a provider code.
func codeForHosts(hosts ...string) string {
	for _, raw := range hosts {
		h := strings.ToLower(raw)
		switch {
		case h == "":
			continue
		case strings.Contains(h, "exmail.qq.com"), strings.Contains(h, "mxdomain.qq.com"):
			return ProviderTencentExmail
		case strings.Contains(h, "qiye.163.com"), strings.Contains(h, "ym.163.com"):
			return ProviderNeteaseQiye
		case strings.Contains(h, "qiye.aliyun.com"), strings.Contains(h, "mxhichina.com"), strings.Contains(h, "alimail"):
			return ProviderAliyun
		case strings.Contains(h, "gmail.com"), strings.Contains(h, "googlemail.com"):
			return ProviderGmail
		case strings.Contains(h, "qq.com"):
			return ProviderQQ
		case strings.Contains(h, "163.com"), strings.Contains(h, "126.com"):
			return ProviderNetease
		case strings.Contains(h, "outlook.com"), strings.Contains(h, "office365.com"):
			return ProviderOutlook
		case strings.Contains(h, "icloud.com"), strings.Contains(h, "me.com"):
			return ProviderICloud
		case strings.Contains(h, "aliyun.com"):
			return ProviderAliyun
		}
	}
	return ProviderCustom
}
