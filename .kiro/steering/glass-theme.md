---
inclusion: fileMatch
fileMatchPattern: 'web/src/{styles/**/*.css,styles/glass*,components/glass/**,components/SkinPicker*,components/SkinMenuItems*,lib/skin*}'
---

# Liquid Glass 液态玻璃皮肤规矩（GL-01）

Decision: `docs/DECISIONS.md` D-29 (pending owner confirmation). Tokens, measured ratios and the trade-offs
against the Apple spec: `docs/design/glass/TOKENS.md`. Design inputs: `docs/design/glass/APPLE-DESIGN.md`
(tokens) + `glisse@1.0.1` (MIT, material). Short rules in `DESIGN.md`「18. 液态玻璃皮肤（GL-01）」.

- **Token-only skin.** The skin is `<html data-theme="glass">`, orthogonal to `.light` / `.dark`. Tokens live
  in `web/src/styles/glass.css` (imported after `kiroween.css`) as overrides of variables that already exist
  in `porcelain.css`: light under `:root[data-theme="glass"]:not(.dark)`, dark under
  `:root.dark[data-theme="glass"]`. The only new variables are skin-only `--gl-*`. Never edit porcelain or
  kiroween values or rules, and never add skin-specific Tailwind classes to pages. Every HSL color token
  porcelain defines must be overridden in both variants (the test checks it).
- **WCAG 2.2 AA in both variants.** Same thresholds as Kiroween: text tiers and accent/link text ≥ 4.5:1 on
  every solid surface; text on filled buttons ≥ 4.5:1; `--input` and `--ring` ≥ 3:1; semantic colors ≥ 4.5:1
  on their soft badge, card, background and raised surface, hue ≥ 20° apart from each other and the accent.
  Translucent fills (`--gl-chrome-fill`, `--glass-bg`) are measured after compositing over the worst solid
  behind them (ambient stops + page surfaces). After changing tokens run
  `corepack pnpm@9.15.0 --filter @unifold/web exec vitest run src/styles/glassContrast.test.ts` and update the
  TOKENS.md §4 table with the measured numbers. Never loosen the thresholds.
- **Readability first.** Blur and translucency only on shell chrome: top bar, sidebar, mobile tab bar, login
  card (`data-chrome="header|sidebar|tabbar|login"`), plus popovers/menus/toasts via the near-opaque
  `--glass-bg` (alpha ≥ 0.85). `<main data-surface="content">` stays solid, so the mail list, reading pane,
  approval cards and form inputs never sit on glass. `@supports not (backdrop-filter: blur(1px))` and
  `@media (prefers-reduced-transparency: reduce)` hide `.gl-layer` and put every chrome back on a solid token.
- **Glisse usage.** Only `web/src/components/glass/glisseMaterial.ts` imports `glisse`, and only
  `GlassChrome` loads it through `React.lazy(() => import('./glisseMaterial'))`. Use only `Glass`
  (`variant="regular"`) as a decorative under-layer: first child of the chrome host, absolutely positioned,
  `aria-hidden`, `inert`, `pointer-events: none`, never wrapping or replacing a control. Buttons, inputs and
  menus stay shadcn/ui from `web/src/components/ui/` (iron rule 10). The wrapper carries
  `data-theme={dark ? 'dark' : 'light'}` from `useDarkClass()` because Glisse reads that attribute. After a
  build, glisse must appear only in `dist/assets/glisseMaterial-*.js`; Glisse's injected `<style>` may only
  declare `--lg-*` variables and `.lg-*` classes (guard: `components/glass/glisseStyles.test.ts`).
- **Backdrop.** `GlassBackdrop` is a CSS-only colour field (`--gl-ambient-*` radial glows), `fixed -z-10` in
  the App root (`placement="shell"`) or `fixed z-0` on the login page, `aria-hidden`, no pointer events. No
  Apple wallpapers, images, icons or Glisse docs assets, ever. The App root is isolated with
  `:has(> .gl-backdrop)` because `[data-shell]`, `[data-slot]`, `[data-dot]` and `[data-badge]` hooks are
  reserved for `kiroween.css` (guard: `KiroweenSkinIsolation.test.tsx`).
- **Motion.** Animate only `transform` / `opacity` (`.gl-drift`); everything is static under
  `prefers-reduced-motion: reduce` (the test checks it).
- **Render gate.** `GlassBackdrop` and `GlassChrome` return `null` unless `useSkin() === 'glass'`.
- **Default.** Stored `unifold.web.skin` wins; otherwise build-time `VITE_DEFAULT_SKIN`
  (`''` | `kiroween` | `glass`). Keep `web/src/lib/skin.ts` and the first-paint inline script in
  `web/vite.config.ts` in sync.
