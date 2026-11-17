# Tasks: Settings grouped compact list (ST-01)

- [x] 1. Write `requirements.md` (inventory + OLD→NEW mapping), `design.md`, `tasks.md`. _R1–R7_
- [x] 2. Rewrite `SecuritySettingsTabs` as deep-link helpers (`resolveSettingsLink`, `readSecurityTab`,
      `writeSecurityTab`, `openSecurityTab`). _R5_
- [x] 3. `settingsCatalog.ts` (groups, rows, bilingual search). _R1, R4_
- [x] 4. `SettingsList`, `SettingsRowDialog`, `SettingsDialogBody`, `SettingsRowValue`. _R1, R2_
- [x] 5. Additive props on existing panels (`compact`, `bare`, `embedded`, `section`, `id`/`hideLabel`);
      `SettingsPanelShell`; `TotpEnrollPanel` extracted. _R2_
- [x] 6. Rebuild `SecuritySettingsPage` (search, groups, deep links, add mailbox). _R1–R5_
- [x] 7. `SkinMenuItems` in App `UserMenu`; App passes `notifications`; `TranslatePanel` links `translate`. _R3, R5_
- [x] 8. zh-CN / en-US strings under `settingsList.*`. _R6.3_
- [x] 9. Tests: rewrite old tab tests; add inventory, search, deep-link, skin quick-switch tests. _R7_
- [x] 10. `CODE_MAP.md`; verify web test / typecheck / build, shared test; commit `git commit -s`.
