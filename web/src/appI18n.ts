import i18n from 'i18next'

export const t = (key: string) => i18n.t(key)

const resources = {
  'zh-CN': {
    translation: {
      app: {
        brand: '归一 Unifold', tagline: '自托管多邮箱聚合与 AI Agent 安全网关', logout: '退出登录',
      },
      login: {
        title: '登录', subtitle: '使用管理员账号进入「归一」', username: '用户名', password: '密码',
        submit: '登录', submitting: '正在登录…', totpTitle: '两步验证',
        totpHint: '请输入身份验证器中的 6 位动态码。',
        code: '动态码', verify: '验证并进入', verifying: '正在验证…',
        useRecovery: '使用恢复码', useTotp: '使用动态码', recoveryCode: '恢复码',
        recoveryHint: '请输入 8 位一次性恢复码（形如 A1B2-C3D4）。',
        back: '返回上一步',
        invalidCredentials: '用户名或密码不正确。',
        invalidCode: '动态码或恢复码不正确，请重试。',
        ticketExpired: '验证已超时，请重新输入用户名和密码。',
        rateLimited: '尝试次数过多，请 15 分钟后再试。',
        networkError: '网络异常，请确认服务已启动。',
        errorGeneric: '登录失败，请稍后重试。',
      },
      security: {
        title: '安全设置', subtitle: '为管理员账号开启 TOTP 两步验证，登录时需要额外的 6 位动态码。',
        totpName: '两步验证（TOTP）', enabled: '已启用',
        enabledHint: '两步验证已生效。下次登录时，除密码外还需要输入身份验证器中的动态码。',
        viewCodes: '查看恢复码',
        intro:
          '开启后，每次登录都需要输入身份验证器生成的动态码；即使密码泄露，攻击者也无法进入。',
        start: '开始绑定', starting: '正在生成…', manual: '无法扫码？手动输入密钥：',
        scan: '用 Google Authenticator、1Password 等应用扫描二维码。',
        codeLabel: '输入验证器显示的 6 位动态码', activate: '激活两步验证', activating: '正在激活…',
        recoveryTitle: '请立即保存恢复码',
        recoveryHint:
          '以下 8 个恢复码只显示这一次。每个恢复码只能使用一次，请与密码分开保管。',
        copy: '复制全部', copied: '已复制', copyFailed: '复制失败，请手动选择文本。',
        download: '下载 .txt', saved: '我已保存，关闭',
        errorEnabled: '两步验证已启用。如需重新绑定，请先关闭后再试。',
        errorTicket: '绑定已超时，请重新开始。',
        errorCode: '动态码不正确，请核对后重试。',
        errorExpired: '登录状态已过期，请重新登录。',
        errorGeneric: '操作失败，请稍后重试。',
      },
      banner: {
        title: '主密钥尚未备份',
        body: '系统首次启动自动生成了主密钥（/etc/unifold/master.key），请立即将该密钥文件单独备份到安全位置！数据库与主密钥缺一不可。',
        ack: '我已妥善备份',
        acking: '正在确认…',
        ackNeedLogin: '请先登录管理员账号，再确认已备份。',
        ackFailed: '确认失败，请稍后重试。',
      },
    },
  },
  'en-US': {
    translation: {
      app: {
        brand: 'Unifold', tagline: 'Self-hosted mailbox aggregation and a safe gateway for AI agents', logout: 'Sign out',
      },
      login: {
        title: 'Sign in', subtitle: 'Use your administrator account to enter Unifold',
        username: 'Username', password: 'Password', submit: 'Sign in', submitting: 'Signing in…',
        totpTitle: 'Two-factor verification',
        totpHint: 'Enter the 6-digit code from your authenticator app.',
        code: 'Code', verify: 'Verify and continue', verifying: 'Verifying…',
        useRecovery: 'Use a recovery code', useTotp: 'Use an authenticator code',
        recoveryCode: 'Recovery code',
        recoveryHint: 'Enter one of the 8 single-use recovery codes (e.g. A1B2-C3D4).',
        back: 'Back',
        invalidCredentials: 'Incorrect username or password.',
        invalidCode: 'That code is not valid. Try again.',
        ticketExpired: 'The verification window expired. Sign in again.',
        rateLimited: 'Too many attempts. Try again in 15 minutes.',
        networkError: 'Network error. Is the service running?',
        errorGeneric: 'Sign-in failed. Try again later.',
      },
      security: {
        title: 'Security', subtitle: 'Protect the administrator account with TOTP two-factor authentication.',
        totpName: 'Two-factor authentication (TOTP)', enabled: 'Enabled',
        enabledHint:
          'Two-factor authentication is active. Future sign-ins need both the password and a code.',
        viewCodes: 'View recovery codes',
        intro:
          'Once enabled, every sign-in also requires a code from your authenticator app, so a leaked password alone is not enough.',
        start: 'Set up', starting: 'Generating…', manual: 'Cannot scan? Enter this secret manually:',
        scan: 'Scan the QR code with Google Authenticator, 1Password or a similar app.',
        codeLabel: 'Enter the 6-digit code shown by your app',
        activate: 'Activate two-factor authentication', activating: 'Activating…',
        recoveryTitle: 'Save your recovery codes now',
        recoveryHint:
          'These 8 codes are shown only once. Each code works a single time; keep them apart from your password.',
        copy: 'Copy all', copied: 'Copied', copyFailed: 'Copy failed. Select the text manually.',
        download: 'Download .txt', saved: 'I saved them, close',
        errorEnabled: 'Two-factor authentication is already enabled. Disable it first to re-enrol.',
        errorTicket: 'The enrolment window expired. Start again.',
        errorCode: 'That code is not valid. Check it and try again.',
        errorExpired: 'Your session expired. Sign in again.',
        errorGeneric: 'Something went wrong. Try again later.',
      },
      banner: {
        title: 'Master key not backed up',
        body: 'The master key was generated automatically on first start (/etc/unifold/master.key). Copy that key file to a safe place right now — the database and the master key are both required.',
        ack: 'I have backed it up', acking: 'Confirming…',
        ackNeedLogin: 'Sign in as the administrator before confirming the backup.',
        ackFailed: 'Could not record the confirmation. Try again later.',
      },
    },
  },
} as const

void i18n.init({
  initAsync: false, lng: 'zh-CN', fallbackLng: 'en-US', supportedLngs: ['zh-CN', 'en-US'],
  interpolation: { escapeValue: false }, resources,
})
