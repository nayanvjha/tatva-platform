# G-02 record: Tatva icon system and brand marks

Run 24 Nov 2026 in one session on branch `claude/track-g-02-icons-abc6f7` (cut from `main` `032f0004`). Prompt: `docs/implementation-prompts/G-02-ICON-SYSTEM.md`. Spec: `docs/design-system/ICON_SPECIFICATION.md`.

## Gate and numbers

- No founder gate. Default applied: drawn tiles for rooms, surfaces, materials and categories; monograms for trades (`apps/mobile/src/components/discovery/TradeMarks.tsx`, untouched).
- No numbers taken: no migration, seed or contracts change (recorded in `RESERVATIONS.md`).

## Inspect first (re-counted 24 Nov 2026 on `main` `032f0004`)

| Item | Found |
|---|---|
| Web files importing `lucide-react` (non-test) | 92 (audit said 100) |
| Phone files importing `lucide-react-native` (non-test) | 171 (audit 170, spot check 169) |
| `packages/ui-web` files importing `lucide-react` (moved there by G-01) | 11 |
| Test files importing Lucide | 1 web, 8 phone |
| Distinct Lucide names in use | 200: the audit's 199 (including the `LucideIcon` type) plus `Grid3x3` (console kit page only) |
| Files drawing raw SVG on purpose | 11 web, 7 phone (now the lint exemption list in `eslint.config.mjs`, `RAW_SVG_EXEMPT`) |
| Brand | `apps/web/src/components/Wordmark.tsx`; `apps/web/public/brand/tatva-{wordmark,symbol}-{ink,ivory}.png`, `tatva-share.png`; phone `apps/mobile/assets/wordmark-{ink,ivory}.png` (used by `welcome.tsx`, `AppBar.tsx`, `SignInParts.tsx`, `pro/ProScreen.tsx`), `apps/mobile/assets/icon.png`, `adaptive-foreground.png`, `splash-symbol.png` (Expo app icon and splash, `app.config.ts`) |
| `react-native-svg` | 15.15.4 |
| `packages/ui-web` icon slots | `IconButton.icon`, `MenuItemDef.icon`, `Menu.trigger`, all `ReactNode` |
| Vector brand master | None in the repository or `DESIGN/00-REFERENCE-ARTBOARDS/02-ASSETS/brand` (PNG only) |

## Package layout (`packages/icons`, `@tatva/icons`)

```
icons.json                 184 names: category, sizes, fillable, keywords, replacesLucide[], alsoFromLucide[], legacy
svg/24/<name>.svg          41 Tatva masters; <name>.fill.svg for 8 fillable names
svgo.config.mjs            keeps viewBox and cap, join, miter-limit; 2 decimals; no merged paths
scripts/svg-lib.mjs        parser and the automated checklist (items 1 to 5, plus straight-stroke snapping from item 7)
scripts/build.mjs          writes src/names.ts, src/brand.ts, src/web/glyphs/*, src/native/glyphs/*, src/legacy/*; --check fails on stale or hand-edited output
scripts/check.mjs          runs the checklist on every shipped drawing (authored and after SVGO)
scripts/sheet.mjs          the review sheet (items 6 to 11)
scripts/trace-brand.py     vectorises the official brand PNGs
brand/                     tatva-{wordmark,symbol}-{ink,ivory}.svg
src/index.ts               IconName, IconSize (16, 20, 24, 32; default 20), IconTone, isFillable, iconPhase, iconStroke
src/web/Icon.tsx           React DOM Icon; BrandMark
src/native/Icon.tsx        react-native-svg Icon; BrandMark
src/legacy/web.ts, native.ts   phase 1 map, the only Lucide imports in the repository
```

Built to `dist` (CommonJS, like `@tatva/tokens`); web, phone and `@tatva/ui-web` depend on it.

## API as built (spec section 9)

`<Icon name size? px? filled? label? tone? color? />`. `filled` type-checks only for a `FillableIconName` (overloads); passed anyway at run time it falls back to the outline. `label` gives `role="img"` and the name (phone: `accessibilityRole="image"`); no label hides the icon (`aria-hidden`, phone `importantForAccessibility="no-hide-descendants"`). `tone` maps to semantic tokens. Two additions, both recorded here:

- `px`: a pixel size off the scale for the 11 call sites that used 12, 14, 18 or 28 (TD-51 drift). Kept so phase 1 changes no layout; new code uses `size`.
- `color`: an explicit colour. The phone has no inherited text colour (spec 7.1), and 118 phone call sites pass a theme colour.
- Web default tone is `inherit` (currentColor), so icons keep their control's text colour; phone default is `text-secondary`.

Stroke weight renders per size (section 4: 1.25 at 16, 1.5 at 20 and 24, 2 at 32) for Tatva drawings and legacy glyphs alike, so the 176 hand-set `strokeWidth` and 146 `absoluteStrokeWidth` props were dropped. Web legacy icons drew 2 px relative strokes before (1.33 px at 16); they now draw 1.25 px at 16 and 1.5 px at 20. This is the only visible change to legacy glyphs.

## Mapping changes against spec section 12

| Change | Why |
|---|---|
| `status-error` renamed `status-danger`; `info` renamed `status-info` | The prompt's status set names them so; `status-*` prefix rule (section 8) |
| `Grid3x3` added, merged into `view-grid` | Not in the audit; console kit sample only |
| `SquareDot` to `column` (not `snap-point`) | Confirmed use: the Plan Studio column tool |
| `Zap` to `trade-electrical` (not `quick-action`) | Confirmed use: electricians in pro onboarding |
| `Wrench` to `repair` (not `trade-repair`), split `trade-plumbing` | Uses: maintenance banner and Spatial "fix" findings; plumbers in onboarding |
| `AppWindow` to `window`, `Footprints` to `stair`, `MoveHorizontal` to `dimension` | Their only use is the Plan Studio tool rail |
| `PenLine` in the tool rail to `wall`; `Square` there to `room-boundary` | Same rail; elsewhere they stay `edit` and `shape-square` |
| `ShieldCheck` merged into `verified`; `protected` keeps it as a split | `ShieldCheck` is the shipped verified badge (phone `VerifiedBadge`, profile header, verification screens). The only "rights cleared" use (studio library, licensed and permission granted) is `protected`. The spec assumed the reverse |
| Splits recorded: `back` from `ArrowLeft` (6 web back links), `chevron-left` from `ChevronLeft` (previous photo, page, option: 4 files), `compass` from `Compass` (console Vastu and Spatial calibration nav) | Prompt section 9: one glyph, two meanings |
| Dropped from the spec list: `app-window`, `circulation`, `resize-horizontal`, `snap-point`, `quick-action`, `trade-repair` | No call site needs them after the renames |
| New drawn names with no Lucide stand-in: `frame`, `group`, `connector`, `plan-view`, `north-arrow` | Section 13 |

Result: 184 names (spec planned 174), 199 Lucide glyph names each primary for exactly one Tatva name (test).

## Counts before and after

| Measure | Before | After |
|---|---|---|
| Web files importing Lucide (non-test) | 92 | 0 |
| Phone files importing Lucide (non-test) | 171 | 0 |
| `packages/ui-web` files importing Lucide | 11 | 0 |
| Lucide imports anywhere outside `packages/icons/src/legacy` | 283 files | 0 (grep below) |
| Registry names | none | 184 |
| Tatva drawings passing the checklist | 0 | 41 names (49 drawings with 8 filled variants) |
| Names still on a legacy glyph | 199 Lucide names | 143 |
| `title=` on icon-only buttons | unchanged | unchanged: no icon-only button was converted to `IconButton` in this prompt |

Acceptance 1 grep, run before commit:

```
grep -rnE "from ['\"]lucide-react(-native)?['\"]|require\(['\"]lucide" apps packages \
  --include='*.ts' --include='*.tsx' --include='*.mjs' --include='*.js' \
  | grep -v node_modules | grep -v /dist/ | grep -v '^packages/icons/src/legacy/'
(no output)
```

Lucide stays in the three `package.json` files until phase 3 (every name drawn).

## Migration

A one-off codemod (TypeScript checker, so a shadowed local name was never touched) moved 283 files: 290 JSX icons to `<Icon name>`, 734 icon values to name strings, 61 `LucideIcon` types to `IconName`. A second pass rewrote the components in 40 files that rendered an icon prop as a tag (`<Icon size />` with `Icon` a prop) to `<Icon name={icon} />`; the remaining type errors were fixed by hand (string widening in untyped arrays, a local `Icon` function in `SpatialFindingsPanel`). The diff was reviewed for meaning (table above). No file changed layout or props beyond icons; prettier was rerun only on touched files (11 files it reformatted without an icon change were restored).

## Drawings (phase 2)

All hand-authored on the 24 grid, not traced: square caps, mitred joins (limit 4), sharp corners, true arcs for the door swing and rings, 2 by 2 dot squares.

- Navigation: `home`*, `discover`*, `studio`*, `messages`*, `account`*, `notifications`*, `save`*, `back`, `more`, `close`, `add`, `search` (* with filled variant)
- Status: `status-success`, `status-attention`, `status-warning`, `status-danger`, `status-info`
- Canvas tools: `select`*, `hand`, `frame`, `text`, `sticky`, `shape-rectangle`, `shape-ellipse`, `layers`, `crop`, `group`, `connector`, `zoom-in`, `zoom-out`
- Plan tools: `wall`, `door`, `window`, `stair`, `column`, `measure`, `dimension`, `view-3d`, `plan-view`, `compass`, `north-arrow`

Only 24 masters exist; 16, 20 and 32 scale the master with the per-size stroke (optical drawings are optional in the spec and not made). Pixel snapping holds exactly at 24 only.

Review sheet (items 6 to 11, for human review): `docs/design-system/g02-icon-review-sheet.html` (regenerate with `node packages/icons/scripts/sheet.mjs`). One change made after looking at it: the filled `discover` needle cut-out was enlarged because the stroke closed it at 16.

## Brand marks (TD-52)

No vector master exists, so `scripts/trace-brand.py` traces the cleaned ink PNGs (8x upscale, alpha threshold, contours with holes, simplified to within 0.19 of a source pixel; 98.9 percent overlap with the raster for the wordmark, 99.5 percent for the symbol, measured at 8x). Wordmark SVG about 19 KB, symbol about 2 KB. A designer's vector master can replace the four files with no code change. Fill colours sampled from the PNGs (ink `#1C1917`, ivory `#F3EDE7`).

- Web: `Wordmark.tsx`, `public/OpenInApp.tsx` and `public/ProfileNotAvailable.tsx` render `BrandMark` (SVG). The PNGs stay for the favicon and the OpenGraph share image.
- Phone: `welcome.tsx`, `AppBar.tsx`, `SignInParts.tsx`, `pro/ProScreen.tsx` render `BrandMark`; `assets/wordmark-{ink,ivory}.png` removed (no other use). App icon and splash stay PNG (Expo needs raster).

## Kit and phone

- `@tatva/ui-web`: `IconButton.icon`, `MenuItemDef.icon` take a registry name (drawn at 20, 16 in the 32 and 24 buttons and in menus) or a node (`renderIconSlot`).
- Console kit page: new "Icons" section (`kit/IconGallery.tsx`): every name at 24, 20 and 16, filled where fillable, phase label, brand marks on ivory and forest.
- Phone dev kit (`app/dev/kit.tsx`): new "Icons" section (`components/IconGallery.tsx`).
- Phone tab bar: fillable names (`home`, `discover`, `messages`, `account`) show the filled drawing when selected; `gallery`, `dashboard`, `sign-in` have no filled drawing yet and only darken.

## Lint

Root `eslint.config.mjs` adds `tatva-icons/no-lucide` (imports, re-exports, `require` and `jest.mock` of Lucide anywhere except `packages/icons/src/legacy/`) and `tatva-icons/no-raw-svg` (`<svg>` JSX and `react-native-svg` imports in screen code, except `RAW_SVG_EXEMPT` and tests). A custom rule was used instead of `no-restricted-imports` because each workspace lints from its own folder, so path globs in the shared config would not match.

## Out of scope and known costs

- RTL: not supported; directional icons are not mirrored.
- Phase 3 (removing Lucide) not done: 143 names have no drawing.
- The legacy map imports every remaining Lucide glyph wherever `Icon` is used (no per-file tree shaking). Estimate: tens of KB unminified in a web bundle; shrinks to nothing as names are drawn.
- Android square caps at 16 px: not checked; needs the founder phone walk.

## Tests run

| Command | Result |
|---|---|
| `pnpm --filter @tatva/icons test` (build `--check`; checklist on every drawing; name uniqueness; every replaced Lucide name maps to one Tatva name; six merges; no blank icon; `--check` fails on a hand edit; checklist catches bad drawings; security gate; web `Icon` ARIA, phase, stroke per size, filled overload and fallback, tone) | 17 passed; checklist 41 names (49 drawings) pass |
| `@tatva/icons` type check and ESLint | clean |
| `@tatva/ui-web` tests, type check, lint | 16 passed; clean |
| `@tatva/web` vitest | 1,488 passed, 1 failed: `copy-lint.test.ts`, the same five pre-existing em dashes in Spatial files (fails on `main`) |
| `@tatva/web` type check; ESLint | clean; clean (`pnpm lint` stops first at token lint: 2 pre-existing raw colours in `studio.module.css`, untouched) |
| `@tatva/mobile` jest (3 workers) | 2,456 passed (141 suites), including the new `icon.test.tsx`: Icon with and without label, legacy glyph labelled, tab bar filled when selected, wordmark from SVG |
| `@tatva/mobile` type check; lint | clean; clean |
| Playwright `kit-a11y`, `kit`, `public-kit`, `verification-kit`, `hosts`, desktop and mobile, 2 workers (axe on the kit page now including the icon gallery) | 71 passed, 1 skipped (as at G-01) |
| `pnpm check` (repository-wide) | Not run: package-scoped checks above cover every changed package; `prettier --check` fails on `main` already (G-01 record) |

## Screenshots (acceptance 5)

`docs/design-system/g02-screens/`: `kit-icons-{375,768,1280}.png` (console kit icon gallery), `public-{375,768,1280}.png` (public header with the SVG wordmark), `plan-{375,768,1280}.png` (Plan Studio editor with the tool rail on the new plan drawings).

## Founder phone walk (acceptance 6, not done)

After a build the founder asks for, on the iPhone (TestFlight) and the low-end Android phone: open Home, Discover, Ideas, Messages, Account; check each tab icon is sharp and the selected tab is filled (Home, Discover, Messages, Account have filled drawings; Canvas, Portfolio and Sign in only darken); open one board and the board toolbar; open the AI workspace and check its toolbar icons; check the wordmark on Welcome and the app bar; report any icon that looks blurred (especially square caps at 16 px on Android) or wrong for its meaning.
