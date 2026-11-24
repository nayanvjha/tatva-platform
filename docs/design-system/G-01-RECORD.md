# G-01 record: design system foundation

Run 24 Nov 2026 in one session on branch `claude/ecstatic-cannon-3f6109` (cut from `main` `06336279`). Prompt: `docs/implementation-prompts/G-01-DESIGN-SYSTEM-FOUNDATION.md`.

## Decisions and gates

- **D-G-11 and D-G-12 not recorded: tokens added, values not switched.** `semantic.action.forest.*` holds the forest values and no screen uses it; `action.primary` stays bronze. `radius.control` aliases the shipped `radius.ctl` (9999) and `radius.float` aliases `radius.tile` (12); `radius.none` is 0 and `radius.round` 9999. New kit primitives use the role names, so recording D-G-12 later is a two-value JSON change.
- **D-G-09 default applied:** the dark set is built (`theme.dark`, `css/tatva-dark.css`) and shipped off. `features.dark_theme` (seed 065) is off everywhere and its registry entry has `testingDefault: false`, so staging stays light too. While off, the root layout sets `data-theme="light"` on `<html>`, so neither dark selector can match.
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
