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
      `scripts/check-licenses.sh`; commit with `git commit -s`. _AGENTS.md 铁律 8_
