# G-01 record: design system foundation

Run 24 Nov 2026 in one session on branch `claude/ecstatic-cannon-3f6109` (cut from `main` `06336279`). Prompt: `docs/implementation-prompts/G-01-DESIGN-SYSTEM-FOUNDATION.md`.

## Decisions and gates

- **D-G-11 and D-G-12 decided** (`docs/00_MASTER_PLAN.md` section 8.1, recorded on `main` in `a8ad3cac` from the founder's own message of 24 Nov 2026). As G-01 section 3 says, the values are switched **in the kit only**: `radius.control` is 4 px and `radius.float` 8 px; `@tatva/ui-web` uses `control` for buttons, fields, chips, steppers and OTP cells, `float` for dialogs and toasts, `none` for banners, table frames and skeleton blocks, and `round` for avatars, the switch and spinners; kit fills (primary button, filled IconButton, switch on, kit tab indicator) use `action.forest` (new `bg-pressed` added for all three themes). Screens outside the kit keep `action.primary` (bronze) and the shipped radius names until they move onto the kit. The phone is unchanged.
- **D-G-09:** the dark set is built (`theme.dark`, `css/tatva-dark.css`) and shipped off. `features.dark_theme` (seed 065) is off everywhere and its registry entry has `testingDefault: false`, so staging stays light too. While off, the root layout sets `data-theme="light"` on `<html>`, so neither dark selector can match.
- Numbers taken: seed **065**, contracts **0.136.0**. No migration. The reservations ledger lagged `main` (ARD had taken seeds 062 to 064 and contracts to 0.135.0); numbers were read from `main` itself.

## Measures before and after

Counted with `grep`-based scripts on non-test `.tsx` files. Kit share counts files importing `components/ui`, `components/states` or `@tatva/ui-web`. Surfaces: console = `app/console`; public = `app/site` plus `components/public`; Plan Studio = `components/plan-studio`; AI workspace = `components/ai-workspace`.

| Measure | Before | After |
|---|---|---|
| Token lint problems, `apps/web/src` | 155 | 19 |
| of which `spatial-index.module.css` | 136 | 0 |
| Kit share: console | 88 of 119 | 88 of 119 |
| Kit share: public | 10 of 65 | 10 of 65 |
| Kit share: Plan Studio | 0 of 120 | 3 of 120 |
| Kit share: AI workspace | 7 of 19 | 7 of 19 |
| `title=` on DOM elements | 35 | 35 |
| `title` props on components (many become DOM titles) | 384 | 385 |

The audit's 146 and 175 used different counting rules; the numbers above are re-measured with the rules stated here. The one extra `title` prop is a gallery heading, not a tooltip.

## Main CSS file versus the JSON (task 2d)

The hand-kept `tatva-tokens.css` matched the JSON on every shipped value: the generated file differs only in comment wording, font-family quoting, and the `ws-*` colours now being aliases of the new brand names (same hex). No rendered value changed. Proof: `--check` passes on the generated file and `tokens.test.ts` asserts every JSON primitive resolves to the same hex in the CSS.

## Contrast change (section 9: change the value, never the threshold)

The new pair list found one shipped failure: workspace `verified.icon` (gold-deep `#9C7B4C`) on `verified.bg` (`#E6DFC8`) was **2.94:1**, under 3:1 for a non-text mark. Workspace `verified.bg` is now chalk-1 `#F9F6EE`: **3.63:1**. No web or phone screen reads the workspace verified tokens today.

## `--check` fails on a hand edit (acceptance 1)

`tokens.test.ts` copies the generator and outputs to a temporary folder, replaces `#F9F6EE` with `#FFFFFF` in the copied `tatva-tokens.css` and asserts `generate.mjs --check` throws. It does, with "css/tatva-tokens.css is stale or was edited by hand".

## Plan Studio swaps (task 9)

| Component | Result |
|---|---|
| `Modal` | Thin wrapper over kit `DialogFrame`, Studio classes kept |
| `ContextMenu` | Thin wrapper over kit `MenuSurface` (adds type-ahead) |
| `UndoToast` | Thin wrapper over kit `ActionToast` (8 s, hold on hover and focus) |
| `SimpleMenu` | Not moved: a bottom sheet of plain buttons by D-BF-0620; a kit `Menu` would change pinned keyboard behaviour. Listed in `MIGRATION_LIST.md` |

## Not done, with reasons

- Phone gutter 20 to 16 px: recorded as a phone follow-up (G-08), as the prompt says.
- IBM Plex Sans Devanagari is not in the repo; Noto Sans Devanagari (OFL, already a dependency for PDFs) is self-hosted with `unicode-range` instead.
- `packages/ui-native`: out of scope; shared prop types live in `@tatva/ui-web/types`.

## Tests run

| Command | Result |
|---|---|
| `pnpm --filter @tatva/tokens test` (contrast pairs for default, workspace and dark; generated CSS; `--check` on a hand edit) | 22 passed |
| `pnpm --filter @tatva/ui-web test` (IconButton label, Menu keys and type-ahead, ContextMenu on Shift+F10 and not in text fields, Sheet focus trap, Tooltip on focus and Escape, ImageFrame placeholder, focal point and missing state, Button pressed class, SegmentedControl, Text, ActionToast) | 16 passed |
| `pnpm --filter @tatva/web test` | 1,488 passed, 1 failed: `copy-lint.test.ts` finds em dashes in five Spatial files that G-01 did not touch (fails the same on `main`) |
| Plan Studio unit tests (including `a11y/keyboard.test.tsx`) | 890 passed |
| `@tatva/contracts` feature-flag test | 15 passed |
| Type checks: web, ui-web, tokens, api | clean |
| Lint: ui-web, tokens, web token lint | clean (web token lint 19, down from 155) |
| Playwright `kit-a11y`, `kit`, `public-kit`, `verification-kit`, `hosts` (desktop and mobile, 2 workers) | 71 passed, 1 skipped; re-run after the D-G-11 and D-G-12 switch: `kit-a11y`, `kit`, `public-kit` 28 passed (axe clean with forest fills and 4 px controls) |
| Plan Studio Playwright projects `plan-a11y`, `plan-simple-workspace`, `plan-simple-safety`, `plan-furniture-words` | 6 failed, 1 passed, and the **same 6 fail on a clean `main` build** (baseline run in a temporary worktree of `06336279`), so none is caused by G-01. `plan-confirm`, `plan-review` and `plan-behaviour` were skipped by their own setup flags |
| `packages/db` migrator test (settings count 107 to 108) | Not run: Docker (local Postgres) is not running |
| Repository `prettier --check .` | 44 files fail on `main` already; every file G-01 changed is formatted |

The machine's load average reached about 120 from other sessions during the run; Playwright passes reliably with 2 workers.

## Screenshots (acceptance 7)

`docs/design-system/g01-screens/`: `before-*` from a clean build of `main` `06336279`, `after-*` from this branch with the kit switch, for the console kit page (`kit`) and the Plan Studio editor on the sample plan (`plan`) at 375, 768 and 1280 px. The kit page shows the forest action fill and 4 px controls; the Plan Studio editor is unchanged apart from the kit context menu and dialog frame (not open in the shot).
