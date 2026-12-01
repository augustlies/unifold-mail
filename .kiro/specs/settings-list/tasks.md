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

## Review fixes (ST-02, visual review 1440×900, porcelain + Kiroween, light + dark, zh-CN + en-US)

- [x] 11. Light/dark options renamed 跟随系统 / 浅色 / 深色 (System / Light / Dark) in `appearance.*`; every
      `ThemePicker` use picks it up; skin names unchanged. _R3a.1_
- [x] 12. Selected segment in `ThemePicker` / `SkinPicker`: raised tile + `ring-2 ring-inset ring-accent` + `text-accent`
      (raised vs track is ≈1.05:1 in dark, so the ring carries the state). `styles/segmentContrast.test.ts` computes
      accent vs muted / porcelain-raised in all four skin × mode combos (min 5.45:1). _R3a.2_
- [x] 13. Row values: 发件人分类规则 (Sender rules) "N 条" (N rules), AI 访问令牌 (Access tokens) "N 个" (N tokens) (not revoked),
      发信审批记录 (Send approvals) "N 条待审批" (N pending) / 无待审批 (No pending approvals),
      sharing `SENDER_RULES_QUERY_KEY`, `TOKENS_KEY`, `PENDING_APPROVAL_COUNT_KEY` with the panels and the shell badge.
      登录设备 (Sessions) and 两步验证 (Two-factor) skipped: no existing read endpoint. _R3a.3, R2.5_
- [x] 14. Tests updated (labels, page-load calls) and added (counts, contrast); verify; `git commit -s`.
