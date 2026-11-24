# G-02: Tatva icon system and brand marks

| Field | Value |
|---|---|
| Track / branch | G / `track-g/g-02-icon-system` |
| Worktree | `/Volumes/Crucial/Tatva/.wt-g-02` |
| Depends on | G-01 (kit primitives with icon slots, `packages/ui-web`) |
| Gate | none. The founder may choose typographic monograms everywhere instead of drawn tiles (`ICON_SPECIFICATION.md` section 13); default is drawn tiles for rooms, surfaces, materials and categories, monograms for trades |
| Numbers | Reserve at build time from `TATVA-DOCS/30-DIAGNOSIS-AND-TRACKS/RESERVATIONS.md`. Expected: none (no migration, no seed, no contracts change) |
| Flags | none. Icons are not a feature; the swap is controlled by the registry phases below |
| Docs to read | `docs/00_MASTER_PLAN.md` section 3, `docs/design-system/ICON_SPECIFICATION.md` (all), `docs/04_DESIGN_SYSTEM.md` sections 7, 8, 11, `docs/design-system/COMPONENT_INVENTORY.md`, `docs/reverse-engineering/TECHNICAL_DEBT.md` TD-51, TD-52 |

## 1. Objective
Create `packages/icons` with one typed name registry shared by web and phone, an `Icon` component per platform, an SVG build pipeline with an automated grid checklist, and SVG brand marks. Move every Lucide import on web and phone behind the registry (phase 1, legacy glyphs), merge the duplicate meanings, and ship Tatva drawings name by name only when each passes the checklist (phase 2). Lucide is removed (phase 3) only when every registry name has a passing drawing.

## 2. Inspect first
- Lucide usage: `grep -rl "from 'lucide-react'" apps/web/src` and `grep -rl "lucide-react-native" apps/mobile/src`, excluding tests. The audit counted 100 web and 170 phone files and 199 names (`ICON_SPECIFICATION.md` section 12); a spot check on 24 Nov 2026 found 169 phone files. Re-count and record both numbers.
- Brand: `apps/web/src/components/Wordmark.tsx`, `apps/web/public/brand/` (`tatva-wordmark-ink.png`, `tatva-wordmark-ivory.png`, `tatva-symbol-ink.png`, `tatva-symbol-ivory.png`, `tatva-share.png`), and the phone wordmark and app icon sources under `apps/mobile/` (find them; record paths).
- Files that draw with raw SVG on purpose (plan drawings, compass, picture frames): `grep -rl "<svg" apps/web/src apps/mobile/src`. They form the lint exemption list.
- `apps/mobile/src/components/discovery/TradeMarks.tsx` (trade monograms, kept).
- `react-native-svg` version in `apps/mobile/package.json` (15.15.4 at audit).
- `packages/ui-web` icon slots from G-01.
- Record: final file counts, names in use, any Lucide name not in section 12 of the spec (add it to the mapping before migrating).

## 3. Dependencies and gates
- G-01 must be DONE or PARTIAL with `packages/ui-web` present. If not, stop and list.
- No founder gate. Drawing quality is a review step: a name with no passing drawing keeps its legacy glyph; that is not a failure of this prompt.
- Phase 3 (removing Lucide) happens only if every name passes. Expect it not to in this prompt; record the count passed.

## 4. Tasks
1. Create `packages/icons` (`@tatva/icons`) with the layout in `ICON_SPECIFICATION.md` section 10: `svg/24/`, optional `svg/16|20|32/`, `*.fill.svg`, `icons.json`, `svgo.config.mjs`, `scripts/build.mjs` (writes `src/names.ts`, `src/web/glyphs/*.tsx`, `src/native/glyphs/*.tsx`; `--check` fails on stale output), `src/web/Icon.tsx`, `src/native/Icon.tsx`, `src/legacy/`.
2. `icons.json`: one entry per Tatva name (kebab-case, meaning first, British spelling, prefixes per section 8) with category, sizes, fillable, keywords and `replacesLucide[]`. Apply the six merges and the further merges in section 11 (for example `CheckCircle2` and `CircleCheck` to `status-success`; `Sparkles`, `WandSparkles`, `Wand` to `ai`; `ArrowLeft` and `ChevronLeft` used as back to `back`).
3. Registry API exactly as section 9: `IconName`, `IconSize` 16, 20, 24, 32 (default 20), `filled` only for `FillableIconName` (typed overload), `label` gives `role="img"` and an accessible name, absent hides from assistive tech, `tone` maps to semantic tokens.
4. Phase 1 legacy map: `src/legacy/` maps every name to its Lucide glyph. Migrate every web and phone file to `<Icon name>`. Mechanical codemod is allowed; review the diff for meaning (back versus arrow-left, verified versus protected, discover versus compass).
5. Lint: root `eslint.config.mjs` `no-restricted-imports` bans `lucide-react` and `lucide-react-native` everywhere except `packages/icons/src/legacy/`; a second rule bans raw `<svg>` in screen code except the recorded exemption list.
6. Automated checklist (section 10 items 1 to 5) as `packages/icons/scripts/check.mjs` run by the package test: viewBox, no width, height, style, class, id, transform; stroke 1.5 at 24 (and the section 4 widths at other sizes); `stroke-linecap="square"`, `stroke-linejoin="miter"`, miter limit 4; geometry inside the canvas; no raster, text, clip paths or masks; two decimals.
7. Review sheet: `scripts/sheet.mjs` renders every drawing at 16 on ivory and 20 on forest, 1x, 2x, 3x, into one HTML file in the record for human review of items 6 to 11.
8. Phase 2 drawings: hand-author paths on the grid for the first wave, in this order: navigation set (`home`, `discover`, `studio`, `messages`, `account`, `notifications`, `save`, `back`, `more`, `close`, `add`, `search`), status set (`status-success`, `status-attention`, `status-warning`, `status-danger`, `status-info`), then canvas tools and plan tools from section 13. Never trace Lucide or any other set. A drawing ships only when every checklist line passes.
9. Brand marks: wordmark and symbol as SVG (ink and ivory) in `packages/icons/brand/`, `Wordmark.tsx` on web and the phone wordmark use the SVG. Keep PNGs for OpenGraph share images.
10. Wire `Icon` into G-01 primitives (`IconButton`, `Menu` items, `Tooltip` triggers) and the kit gallery page; add an icon gallery section listing every name with its phase (legacy or Tatva).
11. Phone: `Icon` with `react-native-svg`; update the phone dev kit (`apps/mobile/src/app/dev/` kit page) with the gallery.

## 5. Front end
- Web console, public pages, Plan Studio, AI workspace: icons swap through the registry; sizes follow the registry default (20) unless a screen sets one. Fix the 16 px drift (TD-51) only where the spec gives a size.
- Phone: same names; tab bar uses fillable variants for the selected state.
- `title=` attributes on icon-only buttons become `IconButton` labels where touched; record the new `title=` count.
- No placeholder icons: a name with no drawing shows its legacy glyph, never a blank box.

## 6. Back end and database
None. No migration, no route, no seed.

## 7. AI
None. No icon is generated by an AI model.

## 8. Security and privacy
SVGO strips metadata and editor namespaces; the build fails if an SVG contains `<script>`, `on*` attributes or external references.

## 9. Errors and edge cases
- A Lucide name with two meanings in different files: split into two Tatva names and record both.
- `filled` passed for a non-fillable name: type error, and a runtime fallback to outline in production.
- Phone Android rendering of square caps at 16 px: check on the low-end Android phone; record any blur and fix by pixel snapping (section 5), not by changing caps.
- RTL is not supported today; directional icons are not mirrored (record as out of scope).

## 10. Tests
Only one `pnpm check` at a time across all worktrees.
- `pnpm --filter @tatva/icons test`: build `--check`, checklist script on every shipped drawing, name uniqueness, every `replacesLucide` name maps to one Tatva name, no Tatva name reused.
- `pnpm --filter @tatva/web test` and `pnpm --filter @tatva/mobile test`: existing suites pass; a new unit test renders `Icon` with and without `label` and asserts ARIA.
- `pnpm --filter @tatva/web lint` and `pnpm --filter @tatva/mobile lint`: zero Lucide imports outside `packages/icons/src/legacy`.
- `pnpm --filter @tatva/web e2e --project=<kit a11y project from G-01>`: axe on the kit page with icons.

## 11. Acceptance
Done when:
1. Zero `lucide-react` or `lucide-react-native` imports outside `packages/icons/src/legacy` (grep output in the record).
2. Every icon on web and phone renders through `Icon` with a registry name; the six duplicate meanings are one name each.
3. The checklist script passes on every shipped Tatva drawing; the record lists how many names are Tatva and how many still legacy.
4. Wordmark and symbol render from SVG on web and phone.
5. Screenshots at 375, 768 and 1280 widths of the console kit icon gallery, the public header and one Plan Studio toolbar.
6. Founder phone walk (iPhone TestFlight and the low-end Android phone), after a build the founder asks for: open Home, Discover, Ideas, Messages, Account; check each tab icon is sharp and the selected tab is filled; open one board and the board toolbar; open the AI workspace and check the toolbar icons; report any icon that looks blurred or wrong for its meaning.

## 12. Out of scope
Animated icons; illustration; RTL mirroring; removing Lucide before every name passes; changing trade monograms.

## 13. Stop-and-explain points
- If the founder records "monograms everywhere", stop the tile drawings and switch the plan.
- If phase 1 codemod changes more than icons (layout or props), revert that file and list it.

## 14. Reporting
1. Technical report: package layout, counts before and after (files importing Lucide on web and phone, names, Tatva versus legacy), lint result, tests, screenshots, review sheet path.
2. "What happened, in plain words" with every heading in `/Volumes/Crucial/Tatva/CLAUDE.md`.
3. Update the G-02 row in `docs/implementation-prompts/00_RUN_ORDER.md`.
4. Record in `TATVA-DOCS/30-DIAGNOSIS-AND-TRACKS/RESERVATIONS.md` that no numbers were taken (or any that were).
5. Merge into local `main` only. Never push without the founder's explicit go-ahead: a push to GitHub `main` is a staging deploy once CI passes. No EAS update unless the founder asks.
