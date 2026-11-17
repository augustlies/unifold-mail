# Requirements: Kiroween skin (KW-01)

> Card: KW-01 (Kiroween 2026 hackathon). A switchable Halloween **skin** layered on top of the existing
> porcelain / ink-glaze (白瓷 / 墨釉) appearance. It is not a new feature: no backend, no `mobile/`, no new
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
   (Porcelain) and 万圣节 Kiroween.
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
