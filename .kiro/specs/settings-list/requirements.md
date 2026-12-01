# Requirements: Settings as a grouped compact list (ST-01)

Owner feedback: Settings is bloated (left tab rail + large cards with every form expanded) and the taxonomy is
confusing (the skin switch is hard to find; translation settings hide under "AI 与审批" (AI & approvals)).

## 1. Inventory of the current Settings (before ST-01)

Settings lives at `?view=security` (`web/src/pages/SecuritySettingsPage.tsx`), with a left tab rail from
`web/src/components/SecuritySettingsTabs.tsx` (tabs `account`, `security`, `ai`, `backup`; legacy ids `totp`,
`audit` → security, `tokens`, `approvals` → ai).

| # | Item | Old tab › panel | Component | What it does |
|---|---|---|---|---|
| I1 | Enable new-mail notifications | 账户 (Account) › device tools (mobile only) | `DeviceTools layout="settings"` (`MobileShell.tsx`) | Asks the browser for notification permission; shown only while permission is `default`. Desktop has it in the top bar. |
| I2 | Interface language | 账户 (Account) › device tools (mobile only) | `LanguageSwitcher` | System / 简体中文 (Simplified Chinese) / English; saved locally and to `/api/v1/preferences`. Desktop has it in the top bar. |
| I3 | Change username | 账户 (Account) › 登录用户名 (Login username) card | `UsernameChangePanel` | Shows current username; new username + current password. |
| I4 | Change password | 账户 (Account) › 登录密码与会话 (Login password & sessions) card | `PasswordSessionPanel section="password"` | Current / new / confirm; rules hint (≥12 chars); signs out everywhere. |
| I5 | Light / dark theme | 账户 (Account) › 外观主题 (Appearance theme) card | `ThemePicker` | 跟随系统 (Follow system) / 白瓷（浅色）(Porcelain, light) / 墨釉（深色）(Ink glaze, dark). |
| I6 | Skin | 账户 (Account) › 外观主题 (Appearance theme) card › 皮肤 (Skin) | `SkinPicker` (inside `ThemePicker`) | 默认（白瓷）(Default, porcelain) / 万圣节 Kiroween (Halloween Kiroween). |
| I7 | Sign out | 账户 (Account) › button | `SecuritySettingsPage` | Calls `onSignOut`. |
| I8 | Two-factor (TOTP) enrolment + recovery codes | 安全 (Security) › 两步验证 (Two-factor) card | `SecuritySettingsPage` (inline) | Start, QR + manual secret, 6-digit activation, recovery-codes dialog (copy, download, saved, view again). |
| I9 | Sign out all devices | 安全 (Security) › 登出所有设备 (Sign out all devices) card | `PasswordSessionPanel section="sessions"` | Revokes every session. |
| I10 | Audit log | 安全 (Security) › 审计日志 (Audit log) | `AuditLogsPage` | Actor filter, action keyword filter, paging. |
| I11 | AI classify service profiles | AI 与审批 (AI & approvals) › AI 服务 (AI service) › 分类 (Classify) | `AISettingsPanel` → `AIProfileList group="classify"` | Saved profiles: add / edit / test / activate / copy / delete, model picker. |
| I12 | Auto-classify switch | AI 与审批 (AI & approvals) › AI 服务 (AI service) › 分类 (Classify) | `AISettingsPanel` (Switch + confirm) | Turns automatic classification on/off. |
| I13 | Reclassify existing mail | AI 与审批 (AI & approvals) › AI 服务 (AI service) › 分类 (Classify) | `AIReclassifyPanel` | Estimate / start / stop a reclassify job. |
| I14 | AI translate service profiles | AI 与审批 (AI & approvals) › AI 服务 (AI service) › 翻译 (Translate) | `AISettingsPanel` → `AIProfileList group="translate"` | Which chat model translates mail. |
| I15 | AI usage today | AI 与审批 (AI & approvals) › AI 服务 (AI service) footer | `AISettingsPanel` | "今天已用 N 次" (Used N times today) (statistics only). |
| I16 | Sender rules | AI 与审批 (AI & approvals) › 发件人规则 (Sender rules) card | `SenderRulesPanel` | List / delete sender → category rules. |
| I17 | Agent access tokens | AI 与审批 (AI & approvals) › AI 令牌 (AI tokens) | `AgentTokensPage` | List, create (name, permission, mailboxes, send approval, daily limit), MCP snippet, revoke. Per-token "require send approval" is the app's only auto-approve control. |
| I18 | Send approvals queue / history | AI 与审批 (AI & approvals) › 发信审批 (Send approvals) | `ApprovalsPage` | Status filter, approve / reject, full body, history. |
| I19 | Config transfer package | 备份 (Backup) › 跨机器配置迁移包 (Cross-machine config transfer package) card | `BackupConfigTransfer` (in `BackupRestorePage`) | Encrypted export / import of configuration. |
| I20 | Database snapshot | 备份 (Backup) › 整库快照 (Database snapshot) card | `BackupRestorePage` | Password-confirmed full snapshot download with key-separation warning. |
| I21 | Current username display | page header | `SecuritySettingsPage` | Mono username at the top right. |

Related features outside Settings that the new page links to (not moved): connected mailboxes and "add mailbox"
(`AccountsPage`, main nav 邮箱账号 (Mail accounts)). Translation target language has no setting: `useMessageTranslation` derives it
from the UI language. There is no auto-translate feature and no TOTP-disable UI; none is added.

## 2. OLD → NEW mapping

| # | Old tab › panel | New group › row |
|---|---|---|
| I1 | 账户 (Account) › device tools | 阅读与翻译 Reading & translation › 新邮件通知 Notifications (all widths; "开启" (Enable) when permission is `default`) |
| I2 | 账户 (Account) › device tools | 外观 Appearance › 界面语言 Language (inline select) |
| I3 | 账户 (Account) › 登录用户名 (Login username) | 账号与安全 Account & security › 登录用户名 Username (dialog) |
| I4 | 账户 (Account) › 登录密码与会话 (Login password & sessions) | 账号与安全 › 登录密码 Password (dialog, rules hint kept) |
| I5 | 账户 (Account) › 外观主题 (Appearance theme) | 外观 › 亮暗模式 Light / dark (inline segmented) |
| I6 | 账户 (Account) › 外观主题 (Appearance theme) › 皮肤 (Skin) | 外观 › 皮肤 Skin (inline segmented) **and** user menu › 皮肤 (Skin) (radio items) |
| I7 | 账户 (Account) › 退出登录 (Sign out) | 账号与安全 › 退出登录 Sign out (row action) |
| I8 | 安全 (Security) › 两步验证 (Two-factor) | 账号与安全 › 两步验证 Two-factor (dialog; recovery-codes dialog unchanged) |
| I9 | 安全 (Security) › 登出所有设备 (Sign out all devices) | 账号与安全 › 登录设备 Sessions (dialog) |
| I10 | 安全 (Security) › 审计日志 (Audit log) | 账号与安全 › 安全审计日志 Audit log (wide dialog) |
| I11 | AI 与审批 (AI & approvals) › AI 服务 (AI service) › 分类 (Classify) | AI 助手与审批 AI agent & approvals › AI 自动分类 AI classification (wide dialog) |
| I12 | AI 与审批 (AI & approvals) › AI 服务 (AI service) › 分类 (Classify) | AI 助手与审批 › AI 自动分类 (same dialog; row value shows on/off) |
| I13 | AI 与审批 (AI & approvals) › AI 服务 (AI service) › 分类 (Classify) | AI 助手与审批 › AI 自动分类 (same dialog) |
| I14 | AI 与审批 (AI & approvals) › AI 服务 (AI service) › 翻译 (Translate) | 阅读与翻译 › 翻译模型 Translation model (wide dialog; row value shows model) |
| I15 | AI 与审批 (AI & approvals) › AI 服务 (AI service) footer | shown in both the AI classification and the translation-model dialogs |
| I16 | AI 与审批 (AI & approvals) › 发件人规则 (Sender rules) | AI 助手与审批 › 发件人分类规则 Sender rules (wide dialog) |
| I17 | AI 与审批 (AI & approvals) › AI 令牌 (AI tokens) | AI 助手与审批 › AI 访问令牌 Access tokens (wide dialog; keywords include 免确认 / auto-approve) |
| I18 | AI 与审批 (AI & approvals) › 发信审批 (Send approvals) | AI 助手与审批 › 发信审批记录 Send approvals (wide dialog) |
| I19 | 备份 (Backup) › 配置迁移包 (Config transfer package) | 数据与备份 Data & backup › 配置迁移包 Config transfer (wide dialog) |
| I20 | 备份 (Backup) › 整库快照 (Database snapshot) | 数据与备份 › 整库快照 Database snapshot (dialog, warning kept) |
| I21 | page header | 账号与安全 › 登录用户名 row value |
| — | (main nav 邮箱账号 (Mail accounts)) | 邮箱账号 Mail accounts › 已连接的邮箱 "N 个邮箱 › 管理" (Connected mailboxes, "N mailboxes › Manage") (opens the accounts view) |
| — | (main nav 邮箱账号 (Mail accounts) › 添加 (Add)) | 邮箱账号 › 添加邮箱 Add mailbox (opens the existing add-mailbox dialog) |
| — | (derived from UI language) | 阅读与翻译 › 翻译目标语言 Translation target ("跟随界面语言 · 简体中文" (Follow UI language · Simplified Chinese), read-only) |

## 3. Requirements (EARS)

### R1 Layout
1. The settings page SHALL render one scrolling page with no tab rail: a page title, a search box, then the groups
   Appearance, Reading & translation, Mail accounts, AI agent & approvals, Account & security, Data & backup.
2. Each group SHALL be a small heading followed by one inset list (`ui/card`) of rows.
3. Each row SHALL be at least 44px high and show the name, the current value (muted, truncated) when one is known,
   and a trailing action label (修改 / 管理 / 查看 / 添加 / 开启 / 退出 (Edit / Manage / View / Add / Enable / Sign out)) or an inline control.
4. WHERE the viewport is narrow, the row SHALL stack the value under the name.
5. The page SHALL NOT render the old per-tab intro paragraphs or the page subtitle.

### R2 Dialogs
1. WHEN the user activates a dialog row, the system SHALL open a `ui/dialog` titled with the row name and containing
   that item's existing panel without its card chrome.
2. Rows with long lists (AI classification, translation model, sender rules, tokens, approvals, audit log, config
   transfer) SHALL use a wider dialog whose body scrolls inside the viewport.
3. Dialogs SHALL trap focus, close on Esc, and return focus to the row that opened them.
4. A dialog SHALL show one short hint only where it prevents mistakes (password, sessions).
5. Panels inside a dialog SHALL mount only when the dialog opens. On page load the page SHALL request only the row-value
   queries (accounts, AI settings, preferences, sender rules, tokens, pending-approval count), sharing react-query keys
   with the panels; the audit log SHALL NOT be requested on load (ST-02).

### R3 Inline quick controls
1. Skin, light/dark and language SHALL be inline controls in their rows and apply immediately.
2. The user menu in the top bar SHALL offer the two skins as keyboard-operable radio items with i18n labels.

### R3a Selected state and values (ST-02)
1. Light/dark options SHALL read 跟随系统 / 浅色 / 深色 (System / Light / Dark) so they do not reuse skin names.
2. The selected segment of the skin and light/dark controls SHALL have an indicator with ≥ 3:1 non-text contrast
   against the track and the segment in porcelain and Kiroween, light and dark.
3. Rows SHALL show counts where an existing API provides them: sender rules, active tokens, pending approvals.
   Signed-in devices and two-factor status have no read API and SHALL show no value.

### R4 Search
1. The page SHALL provide a search box that filters rows by row name, group name and keywords.
2. Matching SHALL use both the zh-CN and en-US strings regardless of the current UI language.
3. WHEN no row matches, the page SHALL show an empty state that names the query.
4. WHEN the user presses Esc in a non-empty search box, the system SHALL clear the query.

### R5 Deep links
1. `?tab=` SHALL accept every new group id, every row id, the old tab ids (`account`, `security`, `ai`, `backup`) and
   legacy ids (`totp`, `tokens`, `approvals`, `audit`) plus `translate`.
2. WHEN the page loads or `popstate` fires with a `?tab=` value, the system SHALL scroll to and highlight the target
   group; IF the value names a dialog row (e.g. `tokens`, `approvals`, `audit`, `totp`, `translate`), it SHALL open
   that row's dialog.
3. Old tab ids SHALL map: `account`/`security` → Account & security, `ai` → AI agent & approvals, `backup` → Data & backup.
4. `openSecurityTab` and `readSecurityTab` SHALL keep their names and work for every caller.
5. Opening a dialog row SHALL write its id to `?tab=`; closing it SHALL write the group id.

### R6 Visual and i18n
1. All colors, radii and shadows SHALL come from tokens (porcelain light/dark and Kiroween light/dark).
2. Every interactive element SHALL have a visible focus ring and be reachable by keyboard.
3. Every new or changed string SHALL exist in zh-CN and en-US in `packages/shared/src/i18n`.

### R7 Tests
1. Existing tests SHALL pass; old tab-layout tests may be rewritten but keep their functional assertions.
2. New tests SHALL cover inventory completeness, search (zh + en), deep-link mapping and the skin quick switch.
