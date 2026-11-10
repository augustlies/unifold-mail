package autodiscover

// Security modes mirror email_accounts.imap_security / smtp_security.
const (
	SecurityTLS      = "tls"
	SecurityStartTLS = "starttls"
	SecurityNone     = "none"
)

// Provider codes mirror email_accounts.provider_code (docs/BLUEPRINT.md §5.1).
const (
	ProviderNetease       = "netease"
	ProviderQQ            = "qq"
	ProviderGmail         = "gmail"
	ProviderOutlook       = "outlook"
	ProviderICloud        = "icloud"
	ProviderAliyun        = "aliyun"
	ProviderTencentExmail = "tencent_exmail"
	ProviderNeteaseQiye   = "netease_qiye"
	ProviderCustom        = "custom"
)

// builtinProviders is Level 1 of the engine: an exact-domain table so the
// common Chinese and international providers resolve without any network call.
var builtinProviders = map[string]Provider{
	"163.com": {
		Code: ProviderNetease, SendIMAPID: true, Guide: guideNetease,
		IMAP: Server{Host: "imap.163.com", Port: 993, Security: SecurityTLS},
		SMTP: Server{Host: "smtp.163.com", Port: 465, Security: SecurityTLS},
	},
	"126.com": {
		Code: ProviderNetease, SendIMAPID: true, Guide: guideNetease,
		IMAP: Server{Host: "imap.126.com", Port: 993, Security: SecurityTLS},
		SMTP: Server{Host: "smtp.126.com", Port: 465, Security: SecurityTLS},
	},
	"yeah.net": {
		Code: ProviderNetease, SendIMAPID: true, Guide: guideNetease,
		IMAP: Server{Host: "imap.yeah.net", Port: 993, Security: SecurityTLS},
		SMTP: Server{Host: "smtp.yeah.net", Port: 465, Security: SecurityTLS},
	},
	"188.com": {
		Code: ProviderNetease, SendIMAPID: true, Guide: guideNetease,
		IMAP: Server{Host: "imap.188.com", Port: 993, Security: SecurityTLS},
		SMTP: Server{Host: "smtp.188.com", Port: 465, Security: SecurityTLS},
	},
	"qq.com": {
		Code: ProviderQQ, Guide: guideQQ,
		IMAP: Server{Host: "imap.qq.com", Port: 993, Security: SecurityTLS},
		SMTP: Server{Host: "smtp.qq.com", Port: 465, Security: SecurityTLS},
	},
	"vip.qq.com": {
		Code: ProviderQQ, Guide: guideQQ,
		IMAP: Server{Host: "imap.qq.com", Port: 993, Security: SecurityTLS},
		SMTP: Server{Host: "smtp.qq.com", Port: 465, Security: SecurityTLS},
	},
	"foxmail.com": {
		Code: ProviderQQ, Guide: guideQQ,
		IMAP: Server{Host: "imap.qq.com", Port: 993, Security: SecurityTLS},
		SMTP: Server{Host: "smtp.qq.com", Port: 465, Security: SecurityTLS},
	},
	"gmail.com": {
		Code: ProviderGmail, Guide: guideGmail,
		IMAP: Server{Host: "imap.gmail.com", Port: 993, Security: SecurityTLS},
		SMTP: Server{Host: "smtp.gmail.com", Port: 465, Security: SecurityTLS},
	},
	"outlook.com": {
		Code: ProviderOutlook, Guide: guideOutlook,
		IMAP: Server{Host: "outlook.office365.com", Port: 993, Security: SecurityTLS},
		SMTP: Server{Host: "smtp.office365.com", Port: 587, Security: SecurityStartTLS},
	},
	"hotmail.com": {
		Code: ProviderOutlook, Guide: guideOutlook,
		IMAP: Server{Host: "outlook.office365.com", Port: 993, Security: SecurityTLS},
		SMTP: Server{Host: "smtp.office365.com", Port: 587, Security: SecurityStartTLS},
	},
	"live.com": {
		Code: ProviderOutlook, Guide: guideOutlook,
		IMAP: Server{Host: "outlook.office365.com", Port: 993, Security: SecurityTLS},
		SMTP: Server{Host: "smtp.office365.com", Port: 587, Security: SecurityStartTLS},
	},
	"icloud.com": {
		Code: ProviderICloud, Guide: guideICloud,
		IMAP: Server{Host: "imap.mail.me.com", Port: 993, Security: SecurityTLS},
		SMTP: Server{Host: "smtp.mail.me.com", Port: 587, Security: SecurityStartTLS},
	},
	"me.com": {
		Code: ProviderICloud, Guide: guideICloud,
		IMAP: Server{Host: "imap.mail.me.com", Port: 993, Security: SecurityTLS},
		SMTP: Server{Host: "smtp.mail.me.com", Port: 587, Security: SecurityStartTLS},
	},
	"aliyun.com": {
		Code: ProviderAliyun, Guide: guideAliyun,
		IMAP: Server{Host: "imap.aliyun.com", Port: 993, Security: SecurityTLS},
		SMTP: Server{Host: "smtp.aliyun.com", Port: 465, Security: SecurityTLS},
	},
	"sina.com": {
		Code: ProviderCustom, Guide: guideSina,
		IMAP: Server{Host: "imap.sina.com", Port: 993, Security: SecurityTLS},
		SMTP: Server{Host: "smtp.sina.com", Port: 465, Security: SecurityTLS},
	},
	"sohu.com": {
		Code: ProviderCustom, Guide: guideSohu,
		IMAP: Server{Host: "imap.sohu.com", Port: 993, Security: SecurityTLS},
		SMTP: Server{Host: "smtp.sohu.com", Port: 465, Security: SecurityTLS},
	},
	"139.com": {
		Code: ProviderCustom, Guide: guide139,
		IMAP: Server{Host: "imap.139.com", Port: 993, Security: SecurityTLS},
		SMTP: Server{Host: "smtp.139.com", Port: 465, Security: SecurityTLS},
	},
	"189.cn": {
		Code: ProviderCustom, Guide: guide189,
		IMAP: Server{Host: "imap.189.cn", Port: 993, Security: SecurityTLS},
		SMTP: Server{Host: "smtp.189.cn", Port: 465, Security: SecurityTLS},
	},
}

// LookupProvider performs the Level 1 exact-domain lookup.
func LookupProvider(domain string) (Provider, bool) {
	p, ok := builtinProviders[NormalizeDomain(domain)]
	return p, ok
}
