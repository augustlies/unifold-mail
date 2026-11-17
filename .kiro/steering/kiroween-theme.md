---
inclusion: fileMatch
fileMatchPattern: 'web/src/{styles/**/*.css,styles/kiroween*,components/kiroween/**,components/SkinPicker*,lib/skin*}'
---

# Kiroween 万圣节皮肤规矩（KW-01）

Spec: `.kiro/specs/kiroween-theme/`. Decision: `docs/DECISIONS.md` D-26. Tokens and measured ratios:
`docs/design/porcelain/TOKENS.md` §8. Short rules in `DESIGN.md`「Kiroween 皮肤」.

- **Token-only skin.** The skin is `<html data-theme="kiroween">`, orthogonal to `.light` / `.dark`. All of it
  lives in `web/src/styles/kiroween.css` as overrides of variables that already exist in `porcelain.css`:
  light under `:root[data-theme="kiroween"]:not(.dark)`, dark under `:root.dark[data-theme="kiroween"]`.
  Never edit porcelain/墨釉 values or rules for the skin, and never add skin-specific Tailwind classes to
  pages. A skin may re-point a token for one neutral hook attribute (e.g. `[data-avatar="initial"] { --logo-tile:
  var(--kw-avatar) }`, KW-02) instead of changing the shared component. Every HSL color token porcelain defines must be overridden in both variants (the test checks it).
- **WCAG 2.2 AA in both variants.** Text tiers and accent/link text ≥ 4.5:1 on every surface; text on filled
  buttons ≥ 4.5:1; `--input` and `--ring` ≥ 3:1; semantic colors (suspicious / reminder / normal =
  destructive / warning / success) ≥ 4.5:1 on their soft badge and on the card, hue ≥ 20° apart from each
  other and from the accent. After changing tokens run
  `corepack pnpm@9.15.0 --filter @unifold/web exec vitest run src/styles/kiroweenContrast.test.ts` and update
  the TOKENS.md §8 table with the measured numbers. Never loosen the thresholds.
- **Font scope.** Creepster (SIL OFL 1.1) is self-hosted in `web/public/fonts/kiroween/` with its verbatim
  `OFL.txt`; no CDN, `font-display: swap`. Only `h1.font-serif` (page titles, login title) uses it, followed
  by the existing serif stack so Chinese falls back to Noto Serif SC. Never body text, mail list rows, the
  reading-pane subject, buttons or form inputs. Any other font file or OFL text elsewhere needs the owner.
- **Decorations.** Hand-drawn SVG components in `web/src/components/kiroween/` only (no downloaded art, no
  photos). Render only when `useSkin() === 'kiroween'`; `aria-hidden="true"`, `.kw-decor`
  (`pointer-events: none`), no focusable children, colors from `--kw-*` variables (no hex in components).
  Place them in layout-reserved empty space (top-bar `flex-1` gap) or page margins below content (`z-0`),
  never over controls or text, never above dialogs/toasts. Silhouettes (`--kw-bat`, `--kw-web`,
  `--kw-ghost-outline`) stay ≥ 3:1 on `--background` and `--card` in both variants (KW-02). Keep the mail list, approval cards and reading pane
  clean. Animate only `transform` via `.kw-float` / `.kw-flutter`, which are off under
  `prefers-reduced-motion: reduce`.
- **Default.** Stored `unifold.web.skin` wins; otherwise build-time `VITE_DEFAULT_SKIN` (`''` | `kiroween`).
  Keep `web/src/lib/skin.ts` and the first-paint inline script in `web/vite.config.ts` in sync.
