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

var guideNetease = Guide{
	TitleZh: "网易邮箱（163 / 126 / yeah / 188）授权码获取步骤",
	StepsZh: []string{
		"用电脑浏览器登录 mail.163.com（126 邮箱为 mail.126.com），进入「设置 > POP3/SMTP/IMAP」。",
		"开启「IMAP/SMTP 服务」，按页面提示完成手机短信验证。",
		"点击「新增授权密码」，输入自定义名称后获取 16 位授权码。",
		"把授权码填入密码框（不是网页登录密码），保存后即可收信。",
	},
	TitleEn: "NetEase (163 / 126 / yeah / 188) app password",
	StepsEn: []string{
		"Sign in to the NetEase webmail and open Settings > POP3/SMTP/IMAP.",
		"Enable the IMAP/SMTP service and complete the SMS verification.",
		"Create a new authorization code and copy the 16-character value.",
		"Paste that code as the password here; your login password will not work.",
	},
}

var guideQQ = Guide{
	TitleZh: "QQ 邮箱授权码获取步骤",
	StepsZh: []string{
		"登录 mail.qq.com，进入「设置 > 账户」。",
		"找到「POP3/IMAP/SMTP 服务」，开启「IMAP/SMTP 服务」。",
		"按提示发送短信完成验证，页面会生成 16 位授权码。",
		"把授权码填入密码框；QQ 邮箱不接受网页登录密码登录 IMAP。",
	},
	TitleEn: "QQ Mail authorization code",
	StepsEn: []string{
		"Sign in to mail.qq.com and open Settings > Account.",
		"Enable the IMAP/SMTP service under POP3/IMAP/SMTP.",
		"Complete the SMS verification and copy the 16-character code.",
		"Paste the code as the password; the web login password is rejected.",
	},
}

var guideGmail = Guide{
	TitleZh: "Gmail 应用专用密码获取步骤",
	StepsZh: []string{
		"先为 Google 账号开启两步验证（myaccount.google.com/security）。",
		"打开 myaccount.google.com/apppasswords，创建一个应用专用密码。",
		"复制生成的 16 位密码填入此处；普通账号密码无法用于 IMAP。",
		"若无法创建，请确认管理员未禁用应用专用密码。",
	},
	TitleEn: "Gmail app password",
	StepsEn: []string{
		"Turn on 2-Step Verification for the Google account first.",
		"Open myaccount.google.com/apppasswords and create an app password.",
		"Use the generated 16-character password here; the normal password fails.",
		"If the option is missing, ask the admin to allow app passwords.",
	},
}

var guideOutlook = Guide{
	TitleZh: "Outlook / Microsoft 365 应用密码获取步骤",
	StepsZh: []string{
		"登录 account.microsoft.com/security，开启双重验证。",
		"进入「高级安全选项 > 应用密码」，创建一个新密码。",
		"复制生成的密码填入此处；工作账号可能需管理员先允许 IMAP。",
	},
	TitleEn: "Outlook / Microsoft 365 app password",
	StepsEn: []string{
		"Sign in to account.microsoft.com/security and enable two-step verification.",
		"Open Advanced security options > App passwords and create one.",
		"Use that password here; work accounts may need IMAP enabled by an admin.",
	},
}

var guideICloud = Guide{
	TitleZh: "iCloud 邮箱应用专用密码获取步骤",
	StepsZh: []string{
		"登录 appleid.apple.com，进入「登录与安全 > 应用专用密码」。",
		"点击「生成应用专用密码」并复制生成的密码。",
		"把该密码填入此处；Apple ID 主密码无法直接用于 IMAP。",
	},
	TitleEn: "iCloud Mail app-specific password",
	StepsEn: []string{
		"Sign in to appleid.apple.com and open Sign-In and Security > App-Specific Passwords.",
		"Generate a new app-specific password and copy it.",
		"Use it here; the main Apple ID password cannot be used for IMAP.",
	},
}

var guideAliyun = Guide{
	TitleZh: "阿里邮箱授权码获取步骤",
	StepsZh: []string{
		"登录 mail.aliyun.com，进入「设置 > 账户与安全 > 客户端设置」。",
		"开启 IMAP/SMTP 服务并生成客户端授权码。",
		"用授权码代替登录密码填入此处。",
	},
	TitleEn: "Alibaba Mail authorization code",
	StepsEn: []string{
		"Sign in to mail.aliyun.com and open Settings > Account Security > Client settings.",
		"Enable IMAP/SMTP and generate a client authorization code.",
		"Use that code instead of the login password.",
	},
}

var guideSina = Guide{
	TitleZh: "新浪邮箱客户端授权码获取步骤",
	StepsZh: []string{
		"登录 mail.sina.com.cn，进入「设置 > 客户端设置」。",
		"开启 IMAP/SMTP 服务并生成授权码。",
		"把授权码填入密码框。",
	},
	TitleEn: "Sina Mail client authorization code",
	StepsEn: []string{
		"Sign in to mail.sina.com.cn and open Settings > Client settings.",
		"Enable IMAP/SMTP and generate an authorization code.",
		"Paste the code as the password.",
	},
}

var guideSohu = Guide{
	TitleZh: "搜狐邮箱客户端授权码获取步骤",
	StepsZh: []string{
		"登录 mail.sohu.com，进入「设置 > 客户端设置」。",
		"开启 IMAP/SMTP 服务并生成授权码。",
		"把授权码填入密码框。",
	},
	TitleEn: "Sohu Mail client authorization code",
	StepsEn: []string{
		"Sign in to mail.sohu.com and open Settings > Client settings.",
		"Enable IMAP/SMTP and generate an authorization code.",
		"Paste the code as the password.",
	},
}

var guide139 = Guide{
	TitleZh: "139 邮箱授权码获取步骤",
	StepsZh: []string{
		"登录 mail.10086.cn，进入「设置 > 账户与安全」。",
		"开启 IMAP/SMTP 服务并获取客户端授权码。",
		"用授权码填入密码框。",
	},
	TitleEn: "139 Mail authorization code",
	StepsEn: []string{
		"Sign in to mail.10086.cn and open Settings > Account security.",
		"Enable IMAP/SMTP and obtain a client authorization code.",
		"Paste the code as the password.",
	},
}

var guide189 = Guide{
	TitleZh: "189 邮箱授权码获取步骤",
	StepsZh: []string{
		"登录 mail.189.cn，进入「设置 > 客户端设置」。",
		"开启 IMAP/SMTP 服务并生成授权码。",
		"用授权码填入密码框。",
	},
	TitleEn: "189 Mail authorization code",
	StepsEn: []string{
		"Sign in to mail.189.cn and open Settings > Client settings.",
		"Enable IMAP/SMTP and generate an authorization code.",
		"Paste the code as the password.",
	},
}

var guideTencentExmail = Guide{
	TitleZh: "腾讯企业邮专用密码获取步骤",
	StepsZh: []string{
		"请企业管理员在「腾讯企业邮管理后台 > 安全 > 客户端设置」开启 IMAP/SMTP 服务。",
		"登录 exmail.qq.com，进入「设置 > 账户 > 客户端专用密码」生成专用密码。",
		"用专用密码填入密码框；开启了安全登录的企业需先在后台绑定微信。",
	},
	TitleEn: "Tencent Exmail app password",
	StepsEn: []string{
		"Ask the admin to enable IMAP/SMTP in the Tencent Exmail admin console.",
		"Sign in to exmail.qq.com and create a client-specific password.",
		"Use that password here; secure-login tenants must bind WeChat first.",
	},
}

var guideNeteaseQiye = Guide{
	TitleZh: "网易企业邮授权码获取步骤",
	StepsZh: []string{
		"请企业管理员登录 qiye.163.com 管理后台，开启 IMAP/SMTP 服务。",
		"在「设置 > 客户端授权密码」中开启并生成授权码。",
		"用授权码填入密码框。",
	},
	TitleEn: "NetEase enterprise mail authorization code",
	StepsEn: []string{
		"Ask the admin to enable IMAP/SMTP in the qiye.163.com console.",
		"Open Settings > Client authorization password and generate a code.",
		"Use that code as the password.",
	},
}

var guideGeneric = Guide{
	TitleZh: "自定义邮箱配置提示",
	StepsZh: []string{
		"请向邮箱管理员确认 IMAP/SMTP 服务器地址与端口。",
		"确认账号已开启 IMAP 服务，并获取客户端授权码或应用专用密码。",
		"若服务器使用自签证书，请让管理员换成受信任的证书。",
	},
	TitleEn: "Custom mailbox setup",
	StepsEn: []string{
		"Ask the mail admin for the IMAP/SMTP hostnames and ports.",
		"Make sure IMAP is enabled and obtain an app password if required.",
		"Replace self-signed certificates with trusted ones on the server.",
	},
}
