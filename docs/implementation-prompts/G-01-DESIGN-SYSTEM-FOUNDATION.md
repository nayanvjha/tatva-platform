# G-01: Design system foundation (tokens, grid, primitives)

| Field | Value |
|---|---|
| Track / branch | G / `track-g/g-01-design-system-foundation` |
| Worktree | `/Volumes/Crucial/Tatva/.wt-g-01` |
| Depends on | nothing |
| Gate | none. D-G-09 (dark mode) default applies: build dark tokens, ship off. D-G-11 (forest action colour) and D-G-12 (radius 0, 4, 8) are proposed in `04_DESIGN_SYSTEM.md` section 18; see section 3 |
| Numbers | Reserve at build time from `TATVA-DOCS/30-DIAGNOSIS-AND-TRACKS/RESERVATIONS.md`. Expected: one seed (the dark switch), one contracts minor bump (flag registry entry). No migration |
| Flags | `features.dark_theme` (new, seeded off everywhere; registry id `dark_theme`) |
| Docs to read | `docs/00_MASTER_PLAN.md` (sections 3, 8), `docs/04_DESIGN_SYSTEM.md` (all), `docs/design-system/COMPONENT_INVENTORY.md`, `docs/reverse-engineering/TECHNICAL_DEBT.md` TD-36, TD-43 to TD-53, `TATVA-DOCS/14-MVP-DEFINITION/06-TATVA-DESIGN-SYSTEM.md` sections 3, 9, 12 |

## 1. Objective
Give the web one generated token stylesheet, one contrast test that covers every declared pair in every theme, grid, image-ratio and display tokens, a dark token set that ships off, and one web primitive kit (`packages/ui-web`) that adds `IconButton`, `Sheet`, `Tooltip`, `Menu` (with context-menu mode), `Popover` and `ImageFrame`. Migrate Plan Studio's private primitives where the risk is low, and write a migration list for the rest. **This prompt does not change the data model.**

## 2. Inspect first
- `packages/tokens/src/tatva-tokens.json`, `packages/tokens/scripts/generate.mjs` (and its `--check`), `packages/tokens/css/tatva-tokens.css` (hand-kept today, TD-46), `packages/tokens/src/contrast.ts`, `tokens.test.ts`, `workspace-theme.test.ts`, `generated.ts`.
- `scripts/lint-tokens.mjs` and its current count on `apps/web/src` (the audit found 146, 130 in `apps/web/src/components/plan-studio/spatial-index.module.css`).
- `apps/web/src/components/ui/` (Button, Dialog, Field, Toast, Tabs, Status, Skeleton, `button-class.ts`, `kit.test.tsx`), `apps/web/src/app/console/(app)/kit/` gallery.
- Plan Studio private primitives: `apps/web/src/components/plan-studio/Modal.tsx`, `ContextMenu.tsx`, `SimpleMenu.tsx`, `ProjectMenu.tsx`, `UndoToast.tsx`, `SaveNotice.tsx`, `ModeSwitch.tsx`, `ShortcutSheet.tsx`, and the `.btn*` classes in `studio.module.css` (4,542 lines).
- AI workspace scope: `apps/web/src/components/ai-workspace/workspace.module.css` and `[data-tatva-theme="workspace"]`.
- `apps/web/src/app/globals.css` (`.t-*` classes, reduced-motion block, `:lang(hi)`).
- `eslint.config.mjs` (root) for where the freeze rule will go; `apps/web/e2e/plan-a11y.spec.ts` for the axe pattern.
- Record: (a) the token lint count before and after; (b) kit import share per surface (console 88 of 119, public 2 of 56, Plan Studio 0 of 117, AI workspace 7 of 14 at audit time; re-measure with `grep`); (c) the `title=` tooltip count (175 at audit); (d) every place the CSS file differs from the JSON.

## 3. Dependencies and gates
- None blocking. Phone primitives (`packages/ui-native`) are **out of scope** here; only shared prop types land.
- D-G-11 and D-G-12 are not in the master plan register yet. If they are not recorded as decided when you start: add the new tokens (`action.forest`, `radius.none`, `radius.control`, `radius.float`, `radius.round`) and the aliases, but keep the shipped values as what screens render (bronze action, shipped radii). Write in the record "D-G-11 and D-G-12 not recorded: tokens added, values not switched". If they are recorded, switch the values in the kit only.
- D-G-09: the dark set is built and tested; nothing renders dark unless `features.dark_theme` is on and the founder records D-G-09 as "on".

## 4. Tasks
1. Make `tatva-tokens.css` generated from the JSON by `generate.mjs` (like the theme files), with `--check` failing CI on drift. Keep every shipped `--tv-*` name; existing names become aliases where renamed.
2. Add tokens: `layout.columns`, `layout.margin`, `layout.column-gap` per breakpoint (section 7 table), breakpoint `2xl` 1536, spacing 96, 128, 160 (editorial only), `ratio.portrait|landscape|wide|square|panorama` (4:5, 3:2, 16:9, 1:1, 21:9), type roles `display-xl`, `display-l`, `pull-quote`, `credit`, motion `exit` easing and `canvas` 0 ms, radius names above. Media queries stay hand-written (custom properties cannot drive them).
3. Dark set: every semantic role in `04_DESIGN_SYSTEM.md` section 4.4 under `[data-theme="dark"]` plus `@media (prefers-color-scheme: dark)` guarded by `:root:not([data-theme="light"])`. Photos are never inverted or dimmed. Web reads `features.dark_theme` from `GET /app/features`; off means the dark block is never applied (set `data-theme="light"` on `<html>`).
4. Contrast test: create `packages/tokens/src/contrast-pairs.test.ts` reading a declared pair list per theme (`default`, `workspace`, `dark`), thresholds 4.5 text, 3.0 large text (24 px and above only) and non-text, disabled exempt but listed. Move the pairs from `workspace-theme.test.ts` into it. Every semantic token must appear in at least one pair; a test fails if a token has none. Gold-deep as text on ivory must be declared as a forbidden pair and asserted as failing.
5. Create `packages/ui-web` (workspace package `@tatva/ui-web`), move `apps/web/src/components/ui/` and `states/` into it unchanged, re-export from the old path so imports keep working.
6. Add primitives to `@tatva/ui-web`, each with CSS module on tokens only, all states (default, hover, focus-visible, pressed, disabled with reason, loading where relevant): `IconButton` (label required, 24, 32, 44 sizes, `selected`, `badge`), `Tooltip` (hover and focus, Escape closes, never the only label), `Popover`, `Menu` (keyboard roving focus, type-ahead, `ContextMenu` trigger mode on right click and Shift+F10), `Sheet` (side on web, focus trap and return), `ImageFrame` (ratio token, focal point x,y 0 to 1, per-breakpoint ratio, thumbhash or `bg-sunken` placeholder, missing-image state with caption, square corners, never a spinner), plus `SegmentedControl` and a web `Text`.
7. Shared prop types: `packages/ui-web/src/types.ts` exports the prop shapes (`ButtonProps` etc.) so `ui-native` can import them later. Do not create `ui-native` here.
8. Add a web pressed state to `Button` and the phone's size set (sm, md, lg, xl) and `on-image` variant.
9. Low-risk Plan Studio migration: replace `Modal.tsx` internals with kit `Dialog`, `ContextMenu.tsx` and `SimpleMenu.tsx` with kit `Menu`, `UndoToast.tsx` with a kit `Toast` carrying an Undo action. Keep component names as thin wrappers so call sites do not change. Rewrite `spatial-index.module.css` on `--tv-*` tokens. Anything that breaks a Plan Studio Playwright project is reverted and listed.
10. Migration list: write `docs/design-system/MIGRATION_LIST.md` rows for every remaining local primitive (`.btn*` classes, `ProjectMenu`, `SaveNotice`, `ModeSwitch`, AI workspace and Wall Studio locals, the two `ShareDialog.tsx` and two `ExportDialog.tsx`, TD-36), with file, owner prompt, and risk word.
11. Freeze rule in `eslint.config.mjs`: warn (not error) on new files named `*Button*`, `*Menu*`, `*Dialog*`, `*Toast*` outside `packages/ui-web` and the listed legacy files.
12. Gallery: add every new primitive and state to `apps/web/src/app/console/(app)/kit/`.
13. Add a "superseded" header line to the documents in `04_DESIGN_SYSTEM.md` section 17 and point `docs/design-system.md` at `04_DESIGN_SYSTEM.md`.
14. Devanagari: wire the `:lang(hi)` `@font-face` to a self-hosted woff2 with `unicode-range` only if the font files are already licensed in the repo (Noto Sans Devanagari for PDFs); otherwise record it as not done.

## 5. Front end
- Web console, public pages, Plan Studio and AI workspace change only through the kit. No screen gets a new layout in this prompt.
- Icons inside new primitives take a `ReactNode` slot for now; G-02 swaps in the registry `Icon`. Do not import Lucide in `packages/ui-web`.
- No placeholder buttons: gallery demos are real components with real states, not dead buttons.
- Phone: no visible change. Record the 20 to 16 px gutter change as a G-08 or phone follow-up, not done here.

## 6. Back end and database
- No migration, no table, no route. One settings seed for `features.dark_theme` (`{"enabled":false}`) and one registry entry in `packages/contracts/src/feature-flags.ts` (`built: true`, backing `feature('dark_theme')`). The `GET /app/features` exact-shape test is updated if it pins the list.

## 7. AI
None.

## 8. Security and privacy
No new data. CSP: generated CSS stays a file, not inline styles; check `apps/web/src/lib/csp.ts` still passes. Tooltip and Menu must not render HTML from props (text only).

## 9. Errors and edge cases
- Token rename collides with an existing `--tv-*` name: keep the shipped name, alias the new one.
- A contrast pair fails: do not lower the threshold; change the proposed value and record the before and after ratio.
- `ImageFrame` with no width or height known: reserve space from the ratio token so there is no layout shift.
- Reduced motion: every new transition becomes 0.01 ms; Tooltip appears without fade.
- Right click inside a text input must show the browser menu, not the kit `ContextMenu`.

## 10. Tests
Only one `pnpm check` at a time across all worktrees; prefer package-scoped runs.
- `pnpm --filter @tatva/tokens test`: `contrast-pairs.test.ts` (every pair per theme, forbidden pair asserted, every semantic token covered), `tokens.test.ts` (CSS equals generated output), `generate.mjs --check`.
- `pnpm --filter @tatva/ui-web test` (new): IconButton requires `label`; Menu arrow keys, Home, End, type-ahead, Escape returns focus; ContextMenu opens on Shift+F10; Sheet traps focus; Tooltip on focus and Escape; ImageFrame placeholder, focal point to `object-position`, missing-image state; pressed state class present.
- `pnpm --filter @tatva/web test`: existing `kit.test.tsx` and Plan Studio unit tests pass unchanged.
- `pnpm --filter @tatva/web e2e --project=<plan-studio projects>` for the files touched in task 9, plus a new `e2e/kit-a11y.spec.ts` running axe on the console kit page in each state.
- `node scripts/lint-tokens.mjs apps/web/src`: count recorded; `spatial-index.module.css` at 0.

## 11. Acceptance
Done when:
1. `tatva-tokens.css` is generated and `--check` fails on a hand edit (shown in the record).
2. `contrast-pairs.test.ts` passes for default, workspace and dark, and covers every semantic token.
3. Grid, ratio, display and radius tokens exist; dark tokens exist and nothing renders dark with the flag off.
4. `@tatva/ui-web` exports IconButton, Sheet, Tooltip, Menu with ContextMenu, Popover, ImageFrame, SegmentedControl, Text, with gallery entries and tests.
5. Plan Studio `Modal`, `ContextMenu`, `SimpleMenu`, `UndoToast` use the kit, or each one not moved is in the migration list with the reason.
6. Token lint count on `apps/web/src` is lower than the recorded start, and the kit import share per surface is recorded before and after.
7. Screenshots of the console kit page and one Plan Studio screen at 375, 768 and 1280 widths, before and after, are in the record.

## 12. Out of scope
`packages/ui-native` and phone migration; icon drawings (G-02); new pages (G-03, G-04); switching dark mode on; changing D-G-11 or D-G-12 values without a recorded decision; any data model change.

## 13. Stop-and-explain points
- If moving `components/ui` into a package breaks the Next build in a way that needs bundler changes beyond `transpilePackages`, stop and write the options.
- If a Plan Studio swap changes keyboard behaviour that `plan-studio/a11y/keyboard.test.tsx` pins, stop that swap and list it.

## 14. Reporting
1. Technical report: files by area, seed and contracts numbers taken, measures before and after (token lint, kit share, `title=` count), test commands and results, screenshots.
2. "What happened, in plain words" with every heading in `/Volumes/Crucial/Tatva/CLAUDE.md`.
3. Update the G-01 row in `docs/implementation-prompts/00_RUN_ORDER.md` (DONE, or PARTIAL with blockers).
4. Record the numbers taken in `TATVA-DOCS/30-DIAGNOSIS-AND-TRACKS/RESERVATIONS.md`.
5. Merge into local `main` only. Never push without the founder's explicit go-ahead: a push to GitHub `main` is a staging deploy once CI passes. No EAS update unless the founder asks.
