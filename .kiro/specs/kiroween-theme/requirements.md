# Requirements: Kiroween skin (KW-01)

> Card: KW-01 (Kiroween 2026 hackathon). A switchable Halloween **skin** layered on top of the existing
> porcelain / ink-glaze appearance. It is not a new feature: no backend, no `mobile/`, no new
> pages, no new npm or Python dependencies. Rules: `AGENTS.md`, `DESIGN.md`,
> `docs/design/porcelain/TOKENS.md`, `.kiro/steering/kiroween-theme.md`.

## Glossary

- **Appearance**: the existing light/dark choice (`.light` / `.dark` classes on `<html>`, `unifold.web.theme`).
- **Skin**: the new orthogonal choice, `porcelain` (default, attribute absent) or `kiroween`
  (`<html data-theme="kiroween">`), stored in `unifold.web.skin`.
- **Build default**: the build-time env `VITE_DEFAULT_SKIN` (`''` or `kiroween`).

## R1 Skin mechanism

**User story**: As an operator, I want the Halloween look to be a pure token skin, so that the porcelain
theme stays untouched and both light and dark appearances keep working.

1. WHEN `<html>` has `data-theme="kiroween"` THEN the system SHALL render the Kiroween token values; WHEN the
   attribute is absent THEN the system SHALL render the existing porcelain / ink-glaze values unchanged.
2. The system SHALL implement the skin only by overriding existing CSS custom properties in a new stylesheet
   `web/src/styles/kiroween.css`, under `:root[data-theme="kiroween"]:not(.dark)` (light) and
   `:root.dark[data-theme="kiroween"]` (dark).
3. The system SHALL NOT change any existing value or rule in `web/src/styles/porcelain.css`.
4. WHILE the skin is active and the appearance is dark, the system SHALL use a graveyard purple-black canvas
   (`#1A0B2E` family) and a pumpkin-orange primary/accent (`#FF7518` family).
5. WHILE the skin is active and the appearance is light, the system SHALL use a bone/parchment canvas and a
   darker burnt-orange primary/accent.
6. The Kiroween light and dark blocks SHALL each override every HSL color token that the corresponding
   porcelain block defines.

## R2 Accessibility (WCAG 2.2 AA)

**User story**: As a reader, I want the skin to stay as readable as the default theme.

1. Body text, muted text, faint text and accent/link text SHALL reach ≥ 4.5:1 on the canvas and on every
   card/surface token (`background`, `card`, `muted`, `selected`, `porcelain-raised`, `sidebar`,
   `porcelain-reading`, `popover`), in both variants.
2. Text on filled buttons (`primary-foreground` on `primary` / `-hover` / `-active`, `accent-foreground` on
   `accent`, `destructive-foreground` on `destructive`, disabled pair) SHALL reach ≥ 4.5:1.
3. UI component boundaries (`input`) and the focus ring (`ring`) SHALL reach ≥ 3:1 on the canvas and on
   card/reading/raised surfaces. Large headings use `foreground`, so they inherit R2.1.
4. Semantic colors (destructive = suspicious, success = normal, warning = reminder) SHALL reach ≥ 4.5:1 on
   their `*-soft` badge background and on the card, and SHALL stay distinguishable from each other and from
   the accent (hue distance ≥ 20°).
5. A vitest test SHALL compute these pairs from `kiroween.css` with the WCAG relative-luminance formula and
   fail below the thresholds.

## R3 Switching and persistence

**User story**: As a user, I want to pick the skin in settings and see it immediately, without a flash on
reload.

1. The appearance settings area SHALL offer a "Skin / 皮肤" choice with two options: 默认（白瓷）/ Default
   (Porcelain) and 万圣节 Kiroween (Halloween Kiroween).
2. WHEN the user picks a skin THEN the system SHALL apply it at once and SHALL persist it in localStorage key
   `unifold.web.skin` (`porcelain` or `kiroween`).
3. WHEN the page loads THEN the inline first-paint script SHALL set `data-theme` before the first frame,
   based on the stored value or, when there is none, the build default.
4. All labels SHALL come from the shared zh-CN / en-US dictionaries via `appI18n`.
5. IF localStorage is unavailable THEN the system SHALL fall back to the build default and still switch for
   the current session.

## R4 Build-time default

**User story**: As a deployer, I want a demo build to start in Kiroween without code changes.

1. WHEN no skin choice is stored THEN the system SHALL use `VITE_DEFAULT_SKIN`; unset, empty or unknown
   values SHALL mean porcelain.
2. A stored choice SHALL always win over the build default (including an explicit `porcelain`).
3. The Dockerfile web stage SHALL accept `ARG VITE_DEFAULT_SKIN=""` and pass it to the build as `ENV`;
   `docker-compose.yml` SHALL forward it as a build arg. Normal builds stay porcelain.
4. `.env.example` and the README environment table SHALL document the option.

## R5 Fonts

**User story**: As the owner, I want a spooky display face without adding license risk to code.

1. The system SHALL self-host Creepster (SIL OFL 1.1) as WOFF2 together with its verbatim `OFL.txt` in one
   directory, `web/public/fonts/kiroween/`. No Google Fonts link or CDN.
2. `@font-face` SHALL use `font-display: swap`.
3. WHILE the skin is active, page titles (`h1.font-serif`) and the login hero title SHALL use
   `Creepster` first and then the existing serif heading stack (Chinese falls back to Noto Serif SC etc.).
4. Creepster SHALL NOT be used for body text, mail list rows, the reading-pane subject or form inputs.
5. `scripts/check-licenses.sh` SHALL allow OFL-1.1 only for font files under that directory (path-scoped
   entry in `scripts/license-exceptions.txt`) and fail for font files or OFL texts anywhere else.
6. `docs/DECISIONS.md` SHALL record D-26 (owner approval 2026-11-17 13:14, font files in that directory
   only); `THIRD_PARTY_NOTICES.md` SHALL list Creepster.

## R6 Decorations

**User story**: As a user, I want a little Halloween atmosphere without clutter.

1. The system SHALL draw its own simple SVGs (bat, ghost, pumpkin, spiderweb) as React components in
   `web/src/components/kiroween/`; no downloaded art, no photos.
2. WHILE the skin is active, the app shell SHALL show a small spiderweb, bat and ghost in the empty part of
   the top bar, and the login page SHALL show a slightly richer scene (pumpkin + web + bat) in the margins.
3. WHEN the skin is not active THEN no decoration SHALL render.
4. Decorations SHALL be `aria-hidden="true"`, `pointer-events: none`, SHALL NOT cover interactive controls or
   text, and SHALL sit below dialogs and toasts.
5. WHILE `prefers-reduced-motion: reduce` matches, decorations SHALL NOT animate. Animations move only
   `transform`.
6. Decoration colors SHALL come from CSS variables; the mail list, approval cards and reading pane SHALL
   stay free of decorations.

## R7 Kiro extras and docs

1. `.kiro/steering/kiroween-theme.md` SHALL state the skin rules; `.kiro/hooks/theme-contrast-check.kiro.hook`
   SHALL ask the agent to run the contrast test when style files change.
2. `DESIGN.md` SHALL get a short "Kiroween skin" section; `TOKENS.md` SHALL get a new token table with
   measured ratios (existing values untouched); `CODE_MAP.md` SHALL list each new export.

---

# v2: Haunted atmosphere (KW-03)

> Card: KW-03 (Kiroween "Costume Contest"). The KW-01 skin was too subtle. Add clearly more Halloween
> atmosphere while the app stays usable. Scope: `web/` and `packages/shared` i18n only; settings page files
> (`SecuritySettingsPage`, `SecuritySettingsTabs`, `ThemePicker`, `SkinPicker`), backend and `mobile/` are
> out of scope. No new npm deps, fonts or downloaded art.

## R8 Isolation from porcelain

**User story**: As a porcelain user, I want nothing to change when the skin is off.

1. WHEN `data-theme` is not `kiroween` THEN every new decoration component SHALL render nothing, empty states
   SHALL show their existing icon and copy, and the unread dot SHALL keep its existing classes.
2. Every new CSS rule SHALL live in `kiroween.css` under `[data-theme="kiroween"]` (keyframes and `.kw-*`
   utility classes used only by kiroween components excepted); no other stylesheet SHALL target the neutral
   hook attributes (`data-shell`, `data-dot`, `data-slot`, `data-badge`).
3. A test SHALL assert R8.1 and R8.2.

## R9 Cobwebs and dangling spiders

**User story**: As a Kiroween user, I want cobwebs with spiders hanging from the sidebar and top bar.

1. WHILE the skin is on, the desktop sidebar SHALL show a cobweb fanning from its top-right corner with a
   spider on a thread in the empty space right of the brand and compose button; the top bar SHALL show a
   dangling spider next to its existing cobweb.
2. WHERE motion is allowed, spiders SHALL bob vertically (transform only, ≥ 4 s period).

## R10 Drifting ghosts, bats, moon and fog

**User story**: As a Kiroween user, I want a night sky behind the app and the richest scene on login.

1. WHILE the skin is on, the app SHALL paint a backdrop behind the shell (below every shell element): a moon
   with a soft glow and two drifting fog bands, from CSS gradients and hand-written SVG only (no images, no
   `feTurbulence`).
2. The top bar SHALL have one bat and one ghost drifting slowly across its empty gap (≥ 18 s per pass).
3. The login scene SHALL add a moon, drifting fog and a graveyard silhouette (tombstones, bare tree, fence)
   to the existing cobweb, pumpkin, bats and ghost; it SHALL stay below the login card.

## R11 Haunted empty states

**User story**: As a Kiroween user, I want empty states to have a Halloween illustration and copy.

1. WHILE the skin is on, the mail list empty state SHALL show a tombstone-and-ghost illustration with
   "这里静得像墓地……一封信都没有" / "Quiet as a graveyard… no mail here"; WHEN a search query is active it SHALL
   show a jack-o'-lantern with search-specific copy; the approvals "no pending" state SHALL show a cauldron with
   "没有待审批的咒语" / "No spells awaiting approval" style copy.
2. Copy SHALL come from i18n keys `kiroween.empty.*` in both `zh-CN.json` and `en-US.json`.
3. WHEN the skin is off THEN existing copy and icons SHALL be shown (R8.1).

## R12 Pumpkin unread indicator

1. WHILE the skin is on, the unread dot SHALL render as a small pumpkin glyph in `--accent` with a
   `--kw-pumpkin-stem` stem, at the same position, scaled with `transform` so layout does not move.
2. Its role, accessible name and `title` SHALL be unchanged.

## R13 Eerie glow and themed cursor

1. WHILE the skin is on, buttons (except the link variant) SHALL gain a pumpkin glow shadow with a vertical
   offset and blur on hover and `focus-visible`, added to their existing shadow and focus ring (ring stays).
2. WHILE the skin is on, general UI SHALL use a bat-tailed arrow cursor (hotspot at the tip, `auto`
   fallback); links, buttons, tabs, menu items, labels and selects SHALL use a pumpkin arrow (`pointer`
   fallback); text inputs, textareas and `contenteditable` SHALL keep `cursor: text`; disabled controls keep
   their own cursor.
3. The pending-approval count badge SHALL take a tombstone outline (rounded top, square base).

## R14 Safety, motion and contrast

1. Every decoration SHALL be `aria-hidden="true"`, `pointer-events: none`, never above text or controls,
   below dialogs/menus/toasts; the mail list rows, reading pane and forms SHALL get no decorations.
2. WHEN `prefers-reduced-motion: reduce` THEN every new animation SHALL be off.
3. New decoration tokens (`--kw-moon-edge`, `--kw-grave`) SHALL be ≥ 3:1 on background, card, muted,
   sidebar and raised in both variants; the guard test SHALL include them.
4. Steering, `DESIGN.md` and `CODE_MAP.md` SHALL describe the v2 additions.
