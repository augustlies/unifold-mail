# Design: Kiroween skin (KW-01)

Requirements: `requirements.md`. Steering: `.kiro/steering/kiroween-theme.md`. Decision: `docs/DECISIONS.md` D-26.

## 1. Architecture

```
<html class="dark?" data-theme="kiroween?">        ← two orthogonal switches
        │                     │
  ThemePicker (.light/.dark)  SkinPicker (data-theme)   ← both inside the appearance card
  unifold.web.theme           unifold.web.skin          ← localStorage
        │                     │
  porcelain.css  ──────────►  kiroween.css              ← same CSS variables, later/higher-specificity override
        │
  tailwind.config.ts maps hsl(var(--x)) → every component picks up the skin for free
```

- **Selectors.** Light: `:root[data-theme="kiroween"]:not(.dark)` (specificity 0,3,0). Dark:
  `:root.dark[data-theme="kiroween"]` (0,3,0). Both beat porcelain's `:root.dark` / `:root.theme-cream`
  (0,2,0), so the result does not depend on stylesheet order. `porcelain.css` is not touched.
- **No page changes for colors.** All pages (login, inbox, approvals, reading pane, settings) already use token
  classes (`bg-card`, `text-muted-foreground`, `bg-primary`, …), so overriding the variables restyles them.
  The reading iframe keeps its neutral white background (existing rule) in every skin.
- **Skin state** (`web/src/lib/skin.ts`): `readSkin()` = stored value if it is `porcelain|kiroween`, else
  `defaultSkin()` from `import.meta.env.VITE_DEFAULT_SKIN` (`kiroween` → kiroween, anything else → porcelain).
  `applySkin()` sets/removes the attribute and stores the value explicitly (storing `porcelain` lets a user
  opt out of a Kiroween build default). `useSkin()` uses `useSyncExternalStore` + `MutationObserver` on the
  `data-theme` attribute, so the picker and decorations follow any change, including the first-paint script.
- **First paint.** `web/vite.config.ts` reads `VITE_DEFAULT_SKIN` with `loadEnv` (also picks up
  `process.env`, so Docker `ENV` works) and injects it into a second inline `<script>` in the HTML shell
  that runs before CSS paints. `App` re-applies `readSkin()` on mount as a fallback.
- **Build default.** Dockerfile web stage: `ARG VITE_DEFAULT_SKIN=""` + `ENV VITE_DEFAULT_SKIN=…` before
  `pnpm --filter @unifold/web build`; `docker-compose.yml` forwards `${VITE_DEFAULT_SKIN:-}` as a build arg.

## 2. Tokens (measured, WCAG relative luminance on browser-rounded RGB)

Full table: `docs/design/porcelain/TOKENS.md` §8. Key values:

| Token | Light (parchment) | Dark (graveyard) |
| :--- | :--- | :--- |
| `--background` | `#F2EADB` | `#1A0B2E` |
| `--card` | `#FAF5EA` | `#22123A` |
| `--porcelain-reading` | `#FCF8F0` | `#1E0F35` |
| `--selected` | `#E5D8C2` | `#342052` |
| `--foreground` | `#22122E` | `#F4EEFF` |
| `--muted-foreground` | `#55465B` | `#C9BCE0` |
| `--faint` | `#67566B` | `#AE9DCB` |
| `--primary` / `-foreground` | `#A8410A` / `#FFF8EE` | `#FF7518` / `#1A0B2E` |
| `--accent` (links, unread dot) | `#9A3B07` | `#FF8A33` |
| `--accent-soft` (selection, witch purple) | `#EBDDF7` | `#4B2770` |
| `--ring` | `#C2540F` | `#FF9A4D` |
| `--input` | `#8E7A5C` | `#8A72B3` |
| `--destructive` (suspicious) | `#A3202F` | `#FF7088` |
| `--warning` (reminder) | `#6B5600` | `#F2D04B` |
| `--success` (normal) | `#2F6B33` | `#7FE08E` |

| Pair | Light | Dark | Min |
| :--- | :--- | :--- | :--- |
| foreground / background | 14.71 | 16.37 | 4.5 |
| muted-foreground / selected | 6.19 | 7.97 | 4.5 |
| faint / selected (worst text pair) | 4.79 | 5.75 | 4.5 |
| accent / selected (worst link pair) | 4.97 | 6.06 | 4.5 |
| primary-foreground / primary | 5.81 | 6.90 | 4.5 |
| primary-disabled-foreground / primary-disabled | 4.80 | 5.30 | 4.5 |
| destructive / destructive-soft | 6.01 | 5.96 | 4.5 |
| warning / warning-soft | 6.04 | 9.42 | 4.5 |
| success / success-soft | 5.42 | 8.83 | 4.5 |
| input / background | 3.45 | 4.54 | 3.0 |
| ring / background | 3.85 | 8.82 | 3.0 |

Semantic hue spacing: warning is a candle yellow (≈48°), not amber, so it stays ≥ 20° from the pumpkin accent
(21–26°); destructive is a blood red (350–353°). The dark primary is light, so filled-button text is dark.

## 3. Fonts and licensing

- Creepster from `google/fonts` `ofl/creepster/` (TTF + `OFL.txt`, OFL text verified as SIL OFL 1.1 and kept
  verbatim). Converted to WOFF2 with fontTools + brotli installed in `/tmp` (outside the repo).
- **Not subset**: the font already covers only Latin (227 code points, 29.8 KB WOFF2), and per the OFL FAQ a
  lossless format conversion is not a Modified Version, whereas subsetting is; Creepster is a Reserved Font
  Name, so keeping the data unchanged lets us keep the name.
- `@font-face` with `font-display: swap` and a `unicode-range` equal to the font's cmap, so CJK text never
  waits for it. The browser downloads it only when an `h1.font-serif` is rendered under the skin.
- Rule: `:root[data-theme="kiroween"][data-theme] h1.font-serif` (attribute repeated to out-rank the
  sans-serif overrides for `.font-serif` in `vite.config.ts`). Stack: `'Creepster'` + existing serif stack.
  `font-synthesis: none` stops faux-bold on the single-weight display face.
- License tooling: `scripts/license-exceptions.txt` line `* OFL-1.1 D-26 fontdir=web/public/fonts/kiroween`;
  `check-licenses.sh` gains `check_fonts`, which fails for any `*.woff2|woff|ttf|otf|*OFL*` file outside the
  registered directory and requires the SIL OFL 1.1 text inside it. The npm parser skips the line.

## 4. Decorations

- `components/kiroween/KiroweenArt.tsx`: hand-written SVG paths (bat, ghost, pumpkin, quarter spiderweb with
  computed spokes/rings and an optional spider). Fill/stroke `hsl(var(--kw-*))`.
- `components/kiroween/KiroweenDecor.tsx`:
  - `KiroweenHeaderDecor` is a `flex-1 min-w-0 overflow-hidden` child of the top bar, between the mobile brand
    and the right-side tools, so layout guarantees it never overlaps a control.
  - `KiroweenLoginScene` is `fixed inset-0 z-0 hidden md:block`; the login card wrapper is `relative z-10`.
    At ≥ 768 px the card leaves ≥ 192 px side margins and every piece fits inside them.
  - Both render `null` unless `useSkin() === 'kiroween'`; `aria-hidden="true"`, `.kw-decor` (`pointer-events:
    none`), z-index 0, below dialogs/toasts (z-50).
- Motion: `.kw-float` / `.kw-flutter` keyframes animate `transform` only, applied inside
  `@media (prefers-reduced-motion: no-preference)` and explicitly `animation: none` under `reduce`.

## 5. Files

| File | Change |
| :--- | :--- |
| `web/src/styles/kiroween.css` | new: tokens light+dark, `--kw-*`, `@font-face`, heading rule, decor CSS |
| `web/src/lib/skin.ts` | new: skin state helpers + `useSkin` |
| `web/src/components/SkinPicker.tsx` | new: two-option skin control |
| `web/src/components/ThemePicker.tsx` | renders `<SkinPicker />` in the appearance card |
| `web/src/components/kiroween/KiroweenArt.tsx`, `KiroweenDecor.tsx` | new: SVG art and placement |
| `web/src/App.tsx` | imports `kiroween.css`, header decor, mount-time `setSkinAttribute(readSkin())` |
| `web/src/pages/LoginPage.tsx` | login scene + `relative z-10` wrapper |
| `web/vite.config.ts` | `loadEnv` default skin + first-paint inline script |
| `packages/shared/src/i18n/{zh-CN,en-US}.json` | `appearance.skin.*` |
| `web/public/fonts/kiroween/` | `Creepster-Regular.woff2`, `OFL.txt` |
| tests | `styles/kiroweenContrast.test.ts`, `lib/skin.test.ts`, `components/SkinPicker.test.tsx`, `components/kiroween/KiroweenDecor.test.tsx` |
| `Dockerfile`, `docker-compose.yml`, `.env.example`, `README.md` | `VITE_DEFAULT_SKIN` |
| `scripts/check-licenses.sh`, `scripts/license-exceptions.txt` | path-scoped OFL check |
| `docs/DECISIONS.md`, `THIRD_PARTY_NOTICES.md`, `DESIGN.md`, `docs/design/porcelain/TOKENS.md`, `CODE_MAP.md` | docs |
| `.kiro/steering/kiroween-theme.md`, `.kiro/hooks/theme-contrast-check.kiro.hook`, `.kiro/README.md` | Kiro extras |

## 6. Testing

- `kiroweenContrast.test.ts`: parses both blocks, asserts all text pairs ≥ 4.5:1 on 8 surfaces, button
  pairs, semantic pairs, `input`/`ring` ≥ 3:1, hue spacing ≥ 20°, full coverage of porcelain HSL tokens,
  selector scoping, porcelain.css free of skin rules, font self-hosting and h1-only scope, reduced motion.
  A deliberate mutation (dark `--faint` to 40% L) was confirmed to fail it.
- `skin.test.ts`: env default, stored-wins, invalid values, storage failure, attribute/storage effects,
  inline-script contract. `SkinPicker.test.tsx`: UI toggling and orthogonality with dark mode.
  `KiroweenDecor.test.tsx`: nothing in porcelain, aria-hidden/non-focusable, live toggle, no hex colors.

---

# v2 design: haunted atmosphere (KW-03)

## 7. Components (all in `web/src/components/kiroween/`, render `null` unless `useSkin() === 'kiroween'`)

| Component | File | Where | Content |
| --- | --- | --- | --- |
| `KiroweenMoon`, `KiroweenGraveyard`, `KiroweenTombstone`, `KiroweenCauldron`, `KiroweenDanglingSpider` | `KiroweenNightArt.tsx` | art only | hand-written paths, colors from `--kw-*` |
| `KiroweenBackdrop` | `KiroweenAtmosphere.tsx` | first child of the App root (`data-shell="app"`) | moon + glow + 2 fog bands |
| `KiroweenSidebarDecor` | `KiroweenAtmosphere.tsx` | `ml-auto` in the sidebar brand row | top-right cobweb + dangling spider |
| `KiroweenHeaderDecor` (extended) | `KiroweenDecor.tsx` | top-bar `flex-1` gap | + dangling spider, drifting bat and ghost |
| `KiroweenLoginScene` (extended) | `KiroweenDecor.tsx` | login page | + moon, fog, graveyard |
| `KiroweenEmptyArt` | `KiroweenEmptyArt.tsx` | MessageList / ApprovalsPage empty states | `kind`: `inbox` tombstone+ghost, `search` jack-o'-lantern, `approvals` cauldron |

`useKiroweenCopy()` is not needed: callers branch on `useSkin()` and pick `kiroween.empty.*` keys.

## 8. CSS approach (all in `kiroween.css`)

- **Backdrop z-order.** `[data-theme="kiroween"] [data-shell="app"] { isolation: isolate }` makes the App root
  a stacking context; the backdrop is `position: fixed; inset: 0; z-index: -10` (`-z-10`), so it paints above the root's
  `bg-background` and below every shell element (sidebar, slab, header, list, reading pane). Dialogs, menus and
  toasts portal to `<body>`, outside the root, so they stay above. On desktop the backdrop shows in the 12 px
  canvas frame around the slab (moonlight bleeding round the top-right corner, fog along the bottom); on
  mobile it shows wherever the canvas is uncovered. Porcelain never renders the backdrop, and the
  `data-shell` hook has no rule outside the skin.
- **Login.** The scene keeps `fixed inset-0 z-0` under the `relative z-10` card; new layers are ordered moon →
  fog → graveyard → existing art.
- **Fog.** Two `.kw-fog` bands: `radial-gradient` ellipses of `hsl(var(--kw-fog) / α)` (α 0.22 light, 0.14
  dark), 200 % wide, drifting with `translateX` over 70 s / 95 s (alternate). No noise filters.
- **Moon.** SVG disk `--kw-moon` with `--kw-moon-edge` rim and craters; glow is a `radial-gradient` halo.
- **Spider bob.** Inside `KiroweenDanglingSpider` the body group gets `.kw-dangle` (`translateY` 0 → 6 px,
  5.2 s ease-in-out) and the thread line gets `.kw-dangle-thread` (`scaleY` 1 → (L+6)/L with
  `transform-box: fill-box; transform-origin: top`), same duration and easing, so the thread stays attached.
- **Drift.** `.kw-drift`: `translateX(-40px → 100% of the gap)` with opacity fade at the ends, 22 s / 31 s
  linear infinite; the container is `overflow-hidden` so nothing leaves the gap.
- **Unread pumpkin.** MessageRow's dot gets neutral `data-dot="unread"`. Skin rule: `border-radius: 0`,
  `background: linear-gradient(stem 0 30%, accent 30%)`, `mask` = inline SVG pumpkin silhouette with eye
  holes (evenodd), `transform: scale(1.75)`; size, margin and absolute position unchanged → no layout shift.
- **Glow.** Button gets neutral `data-slot="button"` + `data-variant`. Skin rule on
  `:hover:not(:disabled)` / `:focus-visible`: `box-shadow: var(--tw-ring-offset-shadow, 0 0 #0000),
  var(--tw-ring-shadow, 0 0 #0000), var(--tw-shadow, 0 0 #0000), 0 4px 14px -3px hsl(var(--kw-glow) / .55)`,
  so the existing porcelain bevel and the focus ring stay and the glow has offset + blur.
- **Cursor.** Inline SVG data-URI cursors (24 px, hex colours are allowed here only because cursors cannot
  read CSS variables): bat-tailed witch-purple arrow with bone outline (hotspot 3 2, `auto`), pumpkin arrow
  (hotspot 3 2, `pointer`). Text inputs / textarea / `[contenteditable]` → `cursor: text`; `:disabled`
  excluded so `cursor-not-allowed` survives.
- **Badge.** `PendingCountBadge` gets `data-badge="pending"`; skin rule `border-radius: 9px 9px 3px 3px`.

## 9. Motion

All new keyframes (`kw-dangle`, `kw-drift`, `kw-fog`) are attached only inside
`@media (prefers-reduced-motion: no-preference)` and reset to `animation: none` in the `reduce` block,
matching KW-01. Only `transform` and `opacity` animate; at most 2 spiders, 2 drifting figures, 2 fog bands
in the app shell at once.

## 10. New tokens and measured contrast (≥ 3:1, non-text)

| Token | Light | on bg / card / muted / sidebar / raised | Dark | on bg / card / muted / sidebar / raised |
| --- | --- | --- | --- | --- |
| `--kw-moon-edge` | `28 45% 40%` #946338 | 4.28 / 4.71 / 3.99 / 4.44 / 4.96 | `44 45% 72%` #D8C797 | 11.08 / 10.31 / 9.84 / 10.78 / 9.40 |
| `--kw-grave` | `272 24% 40%` #684E7E | 5.90 / 6.48 / 5.49 / 6.11 / 6.82 | `266 28% 52%` #8062A7 | 3.73 / 3.47 / 3.31 / 3.63 / 3.17 |
| `--kw-moon` (fill, edge carries the shape) | `42 90% 80%` | — | `45 90% 88%` | 16.07 on bg |

`--kw-fog` (light `270 30% 72%`, dark `262 40% 78%`) and `--kw-glow` (pumpkin) are atmosphere only. The
pumpkin unread glyph uses `--accent`, already ≥ 4.5:1 on every surface. Empty-state copy uses
`--foreground` / `--muted-foreground` on `--card` / `--muted`, already guarded.

## 11. Testing (v2)

- `kiroweenContrast.test.ts`: new DECOR_PAIRS for `kw-moon-edge`, `kw-grave` on 5 surfaces; rule-shape checks
  (reduced-motion block disables `.kw-dangle`, `.kw-drift`, `.kw-fog`; cursor rules keep `text` for inputs and
  have `auto`/`pointer` fallbacks; glow keeps `--tw-ring-shadow`).
- `KiroweenDecor.test.tsx` (extended): backdrop, sidebar decor and the three empty-state arts are null under porcelain, `aria-hidden`, `.kw-decor`, no focusable nodes, no hex colours.
- `KiroweenSkinIsolation.test.tsx`: MessageList/ApprovalsPage empty states and MessageRow dot under porcelain
  vs kiroween (copy, art, attributes); no stylesheet other than `kiroween.css` targets the hook attributes.
