# Tasks: Kiroween skin (KW-01)

- [x] 1. Write `requirements.md`, `design.md`, `tasks.md` (this file). _R1–R7_
- [x] 2. Pick light/dark token values and measure WCAG ratios (script outside the repo). _R1.4, R1.5, R2_
- [x] 3. Add `web/src/styles/kiroween.css`: light + dark overrides of every porcelain color token, `--kw-*`
      decoration tokens, decor CSS with reduced-motion handling. Leave `porcelain.css` untouched. _R1, R6.5_
- [x] 4. Add `web/src/styles/kiroweenContrast.test.ts` (AA pairs, 3:1 UI pairs, hue spacing, coverage, scope,
      font rules); confirm it fails on a deliberately bad value. _R2.5_
- [x] 5. Add `web/src/lib/skin.ts` (`readSkin`, `defaultSkin`, `applySkin`, `setSkinAttribute`, `useSkin`) and
      `skin.test.ts`. _R3.2, R3.5, R4.1, R4.2_
- [x] 6. First-paint inline script + `loadEnv` default in `web/vite.config.ts`; App mount re-sync. _R3.3_
- [x] 7. `SkinPicker` inside the `ThemePicker` appearance card; `appearance.skin.*` zh-CN / en-US strings;
      `SkinPicker.test.tsx`. _R3.1, R3.4_
- [x] 8. Download Creepster TTF + `OFL.txt` from google/fonts, verify OFL 1.1, convert to WOFF2 with fontTools
      in `/tmp` (no subsetting), place in `web/public/fonts/kiroween/`; `@font-face` + `h1.font-serif` rule. _R5.1–R5.4_
- [x] 9. Path-scoped OFL check in `scripts/check-licenses.sh` + `license-exceptions.txt`; D-26 in
      `docs/DECISIONS.md`; Creepster in `THIRD_PARTY_NOTICES.md`. _R5.5, R5.6_
- [x] 10. Hand-drawn SVGs (`KiroweenArt.tsx`) and placement (`KiroweenDecor.tsx`) in the top bar and login page;
      `KiroweenDecor.test.tsx`. _R6_
- [x] 11. `VITE_DEFAULT_SKIN` in Dockerfile (ARG + ENV), `docker-compose.yml` build arg, `.env.example`, README. _R4.3, R4.4_
- [x] 12. `.kiro/steering/kiroween-theme.md`, `.kiro/hooks/theme-contrast-check.kiro.hook`, `.kiro/README.md`. _R7.1_
- [x] 13. Docs: `DESIGN.md` section, `TOKENS.md` §8 with measured ratios, `CODE_MAP.md` entries. _R7.2_
- [x] 14. Verify: web test, web typecheck, shared test, web build (default and `VITE_DEFAULT_SKIN=kiroween`),
      `scripts/check-licenses.sh`; commit with `git commit -s`. _AGENTS.md Iron Rule 8_

## Review fixes (KW-02, visual review with real backend, 1440×900, zh-CN)

- [x] 15. Kiroween dark: 「我的邮箱」 (My mailboxes) initial avatars were near-white circles with an invisible letter. Root cause:
      `ProviderIcon` fallback uses `bg-logo-tile` + `text-foreground`, and in every dark palette `--logo-tile` is a
      light tile (for colored provider glyphs) while `--foreground` is light (≈ 1.1:1; porcelain dark has the same
      issue, left unchanged on purpose). Fix: neutral `data-avatar="initial"` hook on the fallback only, and in
      `kiroween.css` `:root[data-theme="kiroween"] [data-avatar="initial"] { --logo-tile: var(--kw-avatar) }` with a
      dark witch-purple `--kw-avatar` (#4B2770, letter 10.16:1; light = old tile value, unchanged). Provider glyph
      tiles keep the light tile. Tests: `foreground/kw-avatar` pair, rule-shape test, ProviderIcon attribute tests.
- [x] 16. Kiroween dark: bats were near-black (#0A070D) on #1A0B2E. Dark `--kw-bat` is now lavender #825DAC
      (3.63:1 on background, 3.38:1 on card), eyes stay pumpkin orange; light unchanged. New test: decoration
      silhouettes (`kw-bat`, `kw-web`, `kw-ghost-outline`) ≥ 3:1 on background and card in both variants.
- [x] 17. Docs (TOKENS.md §8, CODE_MAP, steering) updated; web test, web typecheck, shared test, web build re-run;
      new commit `fix(web): [KW-02] Kiroween 深色头像字母与装饰可见度` (Kiroween dark avatar letters and decoration visibility).


## v2: haunted atmosphere (KW-03)

- [x] 18. Spec v2: R8–R14 in `requirements.md`, §7–§11 in `design.md`, tasks 18–25. _R8–R14_
- [x] 19. Tokens `--kw-moon`, `--kw-moon-edge`, `--kw-grave`, `--kw-fog`, `--kw-glow` (both variants), measured;
      DECOR_PAIRS + rule-shape tests in `kiroweenContrast.test.ts`. _R14.3_
- [x] 20. Art: `KiroweenNightArt.tsx` (moon, graveyard, tombstone, cauldron, dangling spider). _R9, R10, R11_
- [x] 21. Placement: `KiroweenAtmosphere.tsx` (backdrop, sidebar decor), extended header decor and login
      scene; App root `data-shell`, sidebar brand row mount. _R9, R10, R14.1_
- [x] 22. Empty states: `KiroweenEmptyArt.tsx`, `kiroween.empty.*` zh-CN/en-US, MessageList + ApprovalsPage
      branch on skin. _R11_
- [x] 23. CSS: backdrop isolation, fog, dangle/drift keyframes with reduced-motion off, pumpkin unread dot
      (`data-dot`), button glow (`data-slot`/`data-variant`), cursors, tombstone badge (`data-badge`). _R12, R13_
- [x] 24. Tests: atmosphere component test, skin isolation test. _R8.3_
- [x] 25. Docs (steering, DESIGN.md, TOKENS.md §8, CODE_MAP.md); web test, typecheck, shared test, build;
      commit `feat(web): [KW-03] …`. _R14.4_

## Review fixes v2 (KW-04, visual review 1440×900, zh-CN, light + dark)

- [x] 26. Login: bare tree hid "AI Agent" in the tagline. Graveyard redrawn so every tall silhouette (tombstones,
      cross, tree, fence) starts at viewBox x < 100 or > 300; the middle keeps only a lowered hill (`.kw-hill`,
      opacity 0.45 in the light skin only). Test: path start x outside the middle band; light-only hill rule.
- [x] 27. Reading pane with no mail selected: `KiroweenReaderPlaceholder` (crystal ball with a ghost, 120 px,
      `kiroween.reader.title` zh/en, original `mail.inbox.selectPrompt` as second line); porcelain placeholder
      unchanged. One ghost drifts in the empty top band of that pane only (`.kw-drift`, static on reduced motion).
- [x] 28. Unread pumpkin: `scale(2.334)` (6 px → ≈ 14 px, still transform only) and bigger eye/mouth cut-outs.
      Desktop footprint 6–20 px from the row edge, sender text starts at 32 px. Test: rendered size 12–16 px.
- [x] 29. Backdrop moon and glow removed (clipped by the viewport corner); the top-bar moon stays.
- [x] 30. Top-bar drifting bat 56 px wide (28 px tall), ghost 26 px wide (30 px tall).
- [x] 31. All skins: inbox search input hides the native `::-webkit-search-cancel-button` / `::-ms-clear`, so
      only our clear button shows. Test in `SearchBar.test.tsx`.
- [x] 32. Docs (CODE_MAP, DESIGN.md), web test, typecheck, shared test, build; commit `fix(web): [KW-04] …`.
