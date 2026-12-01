# Design: Settings as a grouped compact list (ST-01)

Mode: Operate (impeccable). Familiar system-settings pattern (iOS / Android): grouped inset lists, one line per
setting, details in a small dialog. Brand lives in the existing porcelain / Kiroween tokens only.

## Information architecture (deviations from the brief, and why)

- **Notifications** (old mobile-only device tool) sits in *Reading & translation*: it is about receiving mail, and
  no "device" group is worth a heading for one row. It is now visible on desktop too.
- **Translation target language** is a read-only row. The app has no setting for it; `useMessageTranslation` picks
  `zh-CN` or `en-US` from the UI language. The row says "跟随界面语言 · <language>" (Follow UI language · <language>).
- **Auto-translate** does not exist and is not added.
- **"免确认规则" (auto-approve rules)**: the app has no separate auto-approve rule list. Send-approval exemption is the per-token
  "require send approval" switch inside *Access tokens*; the search keywords 免确认 / auto-approve point there.
  *Sender rules* are sender → category rules, kept as their own row.
- **Mail accounts** rows link to the existing accounts view (management) and open the existing add-mailbox dialog;
  `AccountsPage` itself is not changed.
- **Two-factor** has no status API, so its row shows no value; disabling TOTP has no UI today and none is added.
- **AI usage today** appears in both AI dialogs (it was one shared footer before).

## Modules

| File | Role |
|---|---|
| `web/src/components/SecuritySettingsTabs.ts` (was `.tsx`) | Deep-link helpers only: `SettingsGroupId`, `SettingsRowId`, `SecurityTabId`, `resolveSettingsLink`, `readSecurityTab`, `writeSecurityTab`, `openSecurityTab`. File name kept so callers (`InboxPage`, `TranslatePanel`) keep their import. |
| `web/src/components/settings/settingsCatalog.ts` | Groups and rows (id, group, kind, dialog size, action label, hint), `rowsByGroup`, `matchSettingsRows(query)` reading both locale catalogs from `@unifold/shared/i18n`. |
| `web/src/components/settings/SettingsList.tsx` | `SettingsGroup` (heading + `Card` inset list, highlight ring), `SettingsRow` (button row / inline row). |
| `web/src/components/settings/SettingsRowDialog.tsx` | `ui/dialog` wrapper: narrow (`max-w-md`) or wide (`max-w-3xl`, body scrolls). |
| `web/src/components/settings/SettingsDialogBody.tsx` | Maps a dialog row id to its existing panel (`bare` / `embedded` / `section` props). |
| `web/src/components/settings/SettingsRowValue.ts` | Row value strings from cached queries (`['accounts']`, `['ai-settings']`), locale and notification permission. |
| `web/src/components/TotpEnrollPanel.tsx` | TOTP enrolment + recovery-codes dialog, moved out of the page unchanged. |
| `web/src/components/SettingsPanelShell.tsx` | Card or bare wrapper so panels drop their card chrome inside dialogs. |
| `web/src/components/SkinMenuItems.tsx` | Skin radio items for the user menu. |
| `web/src/pages/SecuritySettingsPage.tsx` | Page: title, search, groups, open-row state, deep-link handling, add-mailbox dialog. |

Panel changes are additive optional props, defaults unchanged: `ThemePicker compact`, `SkinPicker compact`,
`LanguageSwitcher id/hideLabel`, `AISettingsPanel section`, `BackupRestorePage section`, `bare` on
`UsernameChangePanel` / `PasswordSessionPanel` / `SenderRulesPanel`, `embedded` on `AgentTokensPage` /
`ApprovalsPage` / `AuditLogsPage` (hides the page title block; the create-token button stays).

`SecuritySettingsPage` drops `deviceSettings` and takes `notifications` (the hook result). App's `UserMenu`
gains `SkinMenuItems`. `TranslatePanel`'s "go to settings" link passes `translate` instead of `ai` (one word) so
it opens the translation-model dialog; `InboxPage` (classification hint) keeps `ai`.

## Deep links

`resolveSettingsLink(value)` returns `{ group, row? }`:

| `?tab=` | group | row (dialog opened) |
|---|---|---|
| `account`, `security` | account | — |
| `totp` / `audit` | account | `totp` / `audit` |
| `ai` | agent | — |
| `tokens` / `approvals` | agent | `tokens` / `approvals` |
| `translate` | reading | `translateModel` |
| `backup` | data | — |
| any group id | that group | — |
| any row id | its group | the row if it is a dialog row |

`App.initialViewFromUrl` still sends `?tab=approvals` without `view=` to the main approvals page (unchanged).

## Search

Index per row = row label + group label + `settingsList.keywords.<row>` in **both** catalogs, lowercased. The query
is split on whitespace; a row matches when every token is a substring. Empty result shows
`settingsList.noResults`. Esc clears a non-empty query.

## Visual

- Group heading: 13px, medium, `text-muted-foreground`, 24px above, 8px below.
- Inset list: `Card` (single `shadow-porcelain` elevation), `divide-y divide-border`, rows `min-h-11`, `px-4 py-2.5`,
  hover `bg-muted`, focus `ring-2 ring-ring` inset. Trailing action label uses `buttonVariants({variant:'outline',size:'sm'})`
  as a span inside the row button (one tab stop per row).
- Highlight (deep link): `ring-2 ring-ring/60` on the group card for 2.4s.
- Dialog body max height `85vh`, scrolls; wide dialog `max-w-3xl`.
- Everything uses existing tokens, so porcelain / Kiroween light and dark follow automatically.
