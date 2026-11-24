# Design system (foundation)

> **Read `docs/04_DESIGN_SYSTEM.md` first (G-01, 24 Nov 2026).** It is the current design system plan; this page is kept for the shipped history it records and is partly outdated (workspace theme, Spatial panels and Wall Studio are not covered here). Tokens: `packages/tokens` (the CSS is generated from the JSON since G-01). Web kit: `packages/ui-web`. Migration list: `docs/design-system/MIGRATION_LIST.md`.

## Sources and authority

| Source | Role here |
|---|---|
| `TATVA-DOCS/14-MVP-DEFINITION/tokens/tatva-tokens.json` | **Machine source of truth**, copied verbatim to `packages/tokens/src/tatva-tokens.json`. Ivory and bronze, from website v6 `base.css` (commit 3ded639). Status in its own header: PROPOSED, pending MVP-D-006 |
| `TATVA-DOCS/14-MVP-DEFINITION/tokens/tatva-tokens.css` | Reference CSS output, copied verbatim to `packages/tokens/css/tatva-tokens.css` and used by the web |
| `TATVA-DOCS/14-MVP-DEFINITION/06-TATVA-DESIGN-SYSTEM.md` | Component anatomy and states (AppBar, BottomNav, SideNav, EmptyState, ErrorState, Button, Banner) |
| `DESIGN/02-DESIGN-SHEETS/src` (design kit, 6 Oct 2026) | **The truth for components since P2.3**: `_kit.css` and `_kit.js` (sizes, states), the controls and content sheets, mobile foundations, admin shell, and `tatva-design-qa.html` (kit decisions, fix round 1). Where it differs from 06, the kit wins |
| `TATVA-DESIGN/` (7 Sep 2026 artboards) | Layout and composition reference. Its palette (paper `#F3EDE7`, gold `#B58124`, ink-filled buttons, dark admin rail) is **superseded** and not used for colour |
| `TATVA-DESIGN/02-ASSETS/brand/` | Official wordmark and symbol PNGs (no SVG exists) |
| `tatva-website` v6 `public/fonts/` | Self-hosted Spectral 500 and IBM Plex Sans 400/500 (web) |

A palette change edits only the `color` group of the JSON, then `pnpm --filter @tatva/tokens generate`.

## How tokens reach each client

```
tatva-tokens.json ──generate.mjs──► packages/tokens/src/generated.ts ──► apps/mobile/src/theme (RN styles)
tatva-tokens.css  ─────────────────────────────────────────────────────► apps/web (CSS variables --tv-*)
```

Drift is tested (`packages/tokens/src/tokens.test.ts`): the generated TS must equal a fresh generation, and every primitive colour in the CSS must equal the JSON.

## Values in use

| Group | Values |
|---|---|
| Grounds | page `#F9F6EE`, subtle `#F3EEE4`, sunken `#EAE4D8`, card `#FCFAF7`, raised `#FFFFFF` |
| Text | primary `#1E1D1A`, secondary `#4A453E`, tertiary `#6B675F`, disabled `#A69C90`, link `#7D5D2E` |
| Action | primary bronze `#7D5D2E` with white text; pressed `#6E5228` |
| Borders | subtle `#E3DCD0`, default `#CFC6B8`, control `#7C7466` |
| Status | success `#2E7256`, warning `#8A5A10`, danger `#8E1B33`, info `#2F5D7C`, each with a soft background |
| Type | Spectral 500 for display, title-1, title-2; IBM Plex Sans 400/500 for everything else. Mobile scale display 32/36, title-1 26/32, title-2 21/27, title-3 18/24, body-lg 17/28, body 15/22, small 14/22, caption 13/20, label 15/20, eyebrow 12/20 uppercase. Desktop display 40/44, title-1 32/36. No letter-spacing except the eyebrow (0.12em; QA-10, D-P2-06) |
| Space | 0, 2, 4, 8, 12, 16, 20, 24, 32, 40, 48, 56, 64, 80 |
| Radius | control 9999 (pills), card 20, image 16, field 14, tile 12, xs 4 |
| Elevation | soft (cards, bottom bar), lift (sheets, drawers, dialogs) |
| Layout | gutter 20 / 40 / 64 at 0 / 768 / 1280; content max 1280; reading max 720; nav 64 (76 at 1280); bottom nav 64; side nav 240 |
| Components | button 40/48/56; field 52; icon button and touch target 44; icons 16/20/24 at 1.5 stroke (Lucide) |

## Built in P1

| Component | Where | Notes |
|---|---|---|
| Web base styles and type roles | `apps/web/src/app/globals.css` | Fonts self-hosted; focus ring 2 px bronze, offset 3; reduced motion honoured |
| Wordmark | `apps/web/src/components/Wordmark.tsx` | Brand PNGs cleaned of an alpha haze by `scripts/clean-brand-png.py` |
| AdminShell (SideNav + top bar) | `apps/web/src/components/admin/` | 240 px light rail, bronze 2 px active indicator, collapses to a modal drawer below 1024 px (focus in, Esc, focus return, background inert) |
| PageHeader | `apps/web/src/components/admin/PageHeader.tsx` | Eyebrow + single h1 in title-1 |
| PublicShell | `apps/web/src/components/public/` | One centred column for header, main and footer |
| EmptyState, NotAvailable (ErrorState "not available") | `apps/web/src/components/states/` and `apps/mobile/src/components/EmptyState.tsx` | 64 px icon circle, title-2, one line, one action; error code shown |
| Native theme | `apps/mobile/src/theme/index.ts` | Semantic colours, type roles with em tracking converted to points, elevation |
| Text, Button, Screen, StatusScreen, BottomNav (guest) | `apps/mobile/src/components`, `src/app/(tabs)/_layout.tsx` | Button: primary and secondary, loading and disabled; BottomNav: white bar, 2 × 24 bronze indicator, labels always visible |

The full component kit (inputs, OTP field, bottom sheet, toast, skeleton, banners, data table, dialog) is P2, aligned with the design kit in P2.3 (below).

## Kit after P2.3 (16 Oct 2026)

Every component and state is in the galleries: app `/dev/kit` (development builds), console `/kit` (local and test). Record: `docs/phase-02-implementation.md`, section P2.3.

### Native components screens use next

| Component | Props worth knowing |
|---|---|
| `AppBar` | `variant` root, back or modal; `title` (string, two lines at most, or a node such as `ProgressSteps`); `back`; `onBack`; `onClose`; `actions` (at most two `{ icon, label, onPress, badge?, selected? }`, the count in the label); `action` (`{ label, onPress, disabled?, loading? }`); `trailing`; `scrolled` |
| `TaskScreen` | `title`, `lede`, `context`, `footer`, `footerEdge`, `canGoBack`, `onBack`, `progress` (`{ step, total, label }`, drawn in the app bar), `appBarTitle`, `appBarActions`, `appBarAction`, `banner`; `appBar={false}` (no bar), `lead` (above the title: ProgressSteps in the body, a banner), `caption` (above the rule), `fill` (content takes the free height) |
| `Screen` | `title`, `eyebrow`, `appBar` (AppBar props, root by default, `false` for none), `banner` |
| `ProgressSteps`, `Timeline` | `step`, `total`, `label`; `steps: { state: done, current, upcoming or blocked; title; detail? }[]` |
| `Stepper` | `label`, `value` (number or null), `onChange`, `min`, `max`, `noun` ("years" gives "Decrease years"), `helper`, `error`, `disabled` |
| `OtpField` | `value`, `onChangeText`, `state` (default, verifying, invalid, expired, locked, success), `message` (tries left, countdown), `label` |
| `PhoneField` | `value` (10 digits), `onChangeText`, `helper`, `error`, `disabled`; `normaliseIndianMobile`, `groupIndianMobile` |
| `TextField` | `disabled` and `readOnly` differ; `status` validating or success; `action` (`{ label, onPress, icon? }`, 44 target); `counterStyle` slash ("7/60") or of ("55 of 60") |
| `Checkbox`, `Radio`, `ChoiceCard`, `Switch` | `checked="mixed"`; `disabled` with `reason` (or `disabledReason`); ChoiceCard `image` (A-06 picture panels); Switch `error` |
| `Select`, `SearchField` | Select `disabled`, `helper`, `loading`, `loadError`, `noMatchHint`; SearchField `disabled`, `disabledReason`, `onFilters`, `filterCount` |
| `ListRow`, `Disclosure` | `value`, `badge`, `disabledReason`, `expanded`; `Disclosure` for the A-18 notice sections |
| `IconButton` | `variant` plain, on-image, filled, outline; `selected` (soft bronze fill); `badge` |
| `Banner`, `Dialog`, `Skeleton`, `ErrorState`, `UploadRow` | Banner `onDismiss`; Dialog `banner`, `children`, `submittingLabel`, `cancelLabel`, `onRequestClose`; Skeleton `preset` card, image, row; ErrorState `retrying` (region retry is secondary); UploadRow phases `queued`, `too_large`, `wrong_type` |

Added for P6 Portfolio (phase 1.4, 16 Oct 2026):

| Component | Props worth knowing |
|---|---|
| `ImageGrid` (`components/ImageGrid.tsx`) | `title` (project title, for names), `photos: GridPhoto[]` (`key`, `phase`, `uri`, `crop`, `progress`, `cover`, `caption`, `slow`), `mode` edit or view, `add` (`{ onPress, disabled?, reason? }`, the reason sits on the line above the grid), `placeholders` (P-05 dashed "Photo n" targets), `loading`, `columns` (else 2 under 768, 3 from 768, 4 from 1024), `onCancel`, `onRetry`, `onRemove`, `onMore` (all take the photo key). View mode opens `ImageViewer` and returns focus to the tile. `TILE_FOR_STAGE` maps the server `ImageStage` to a tile phase |
| `UploadTile` | The in-tile UploadRow, 11 phases: queued, preparing, uploading, checking, ready, failed, stopped, too_large, wrong_type, held, removed. Status on a raised strip at the tile foot; Cancel, Try again, Remove as 44 corner buttons named "Cancel, photo 3", "Try again, photo 3", "Remove photo 3"; ready photos carry the Cover tag and "More options for photo n" |
| `CroppedImage` | Display-time crop from the normalised `ImageCrop`; `frameAspect` 1 for tiles, 4/3 for card covers |
| `ImageViewer` | `visible`, `images` (`key`, `uri`, `caption`, `alt`), `index`, `onClose`, `onIndexChange`, `returnFocusTo`; dark viewer tokens `color.viewerBg`, `viewerText`, `viewerTextSecondary` |
| `PortfolioCard`, `PublicPortfolioCard` (`components/PortfolioCard.tsx`) | Owner: `title`, `meta` (`cardMeta(room, locality, year)`), `photoCount`, `status` (`ownerCardStatus(project)`), `coverUri`, `coverCrop`, `extra` ("1 photo held for review", "2 being checked"), `onPress`, `onMore`, `moreDisabled`, `onContactSupport`. Public (minimal until P8): `title`, `meta`, `photoCount`, `coverUri`, `onPress` |
| `Dialog`, `UploadRow`, `STATUS` | Dialog `secondary` (`{ label, onPress }`, a third action; the way out becomes tertiary); UploadRow phases `stopped` and `removed`; StatusPill key `portfolio.published_not_public` (app only) |

Added for P6 Portfolio (phase 1.7, 16 Oct 2026): Dialog `hideCancel` (one action only, drawn secondary; Android back runs it: the P-14 publish-blocked dialog with "Close"); ImageGrid and UploadTile `morePhases` (phases whose tile carries "More options", default ready only; P-14 Arrange adds checking and held). Local to P-14 and P-05 style work screens: `components/pro/CropSheet.tsx` (dark crop stage, 4:3 and 1:1 Radios, four nudge buttons, `cropFor`, `nudgeCrop`, `canNudge`) and `components/pro/PhotoSource.tsx` (the portfolio source sheet and the camera and photo library notices).

Added in the account and system alignment (16 Oct 2026): Button `trailingIcon` and `accessibilityLabel`; Radio `description` and `trailing` (A-07 rows with a StatusPill); ListRow `accessibilityLabel`; Dialog `cancelLabel`; BottomSheet `notice` (a `Toast` inside the modal) and `tabletPanel` (centred panel from 768); `PushedScreen`, `RowGroup`, `Placeholder` and `SupportContact`; the A-15 write-blocking pattern `useOfflineGate()` from `@/lib/connection` (reason "You are offline").

Large text: the bottom bar labels stop at 115 percent (`TAB_LABEL_MAX_SCALE`); everything else grows, so controls use minimum heights. Fonts are embedded at build time (D-P2-07).

### Web console parts

`OtpField` (with `onComplete`), `ToastProvider` and `useToast` (mounted in AdminShell), `Tabs`, `SearchField` (admin, a GET form for the DataTable toolbar), `Avatar`, `Skeleton`, `PasswordField`, `Button loadingLabel`, `Banner global`, `FilterTabs` with counts, `PageHeader` (`eyebrow` is the rail group, `ruled` for case pages, `description`), `OfflineBanner`. Shell: top bar 56 high with 40 side padding, page padding 32 top and 48 bottom.

## Canvas and boards kit (MB-1, 26 Oct 2026)

Ten components in `apps/mobile/src/components/canvas/`, all pure props, tokens only, 44 pt targets, labels on every control, no press scale under reduced motion. They are built to the PROPOSED resolutions in `DESIGN/01-DESIGN-PROMPTS/71-AMENDMENT-A-DESIGN-RESOLUTIONS.md`; the gallery (`/dev/kit`, section "Canvas and boards") prints the OD-13 rows each piece depends on.

| Component | What it is | Notes |
|---|---|---|
| `MasonryGrid` | Two columns under 768 wide, three from 768, never four; 16 outer, 12 gap; shortest column first; loading, loading more, end, error, empty, offline | FlatList of batches; layout maths in `masonry-layout.ts` |
| `IdeaTile` | A photo at its own aspect clamped 3:4 to 4:3, caption under it (room, maker), save control at the top-end corner | thumbhash blur under the image, failed state "Tap to try again" |
| `SaveSheet` | One tap saves to the suggested board, "Saved to {board}" with Change and Undo (4,000 ms), inline create, guest and offline states | no sharing switch |
| `BoardCard` | 4:5 cover (cover, mosaic, name, empty), meta line, at most one tag; row variant for the save sheet | "Shared" wins over "Made with AI" |
| `PaletteStrip` | Up to 8 approximate colours, hidden under 3 | hairline on every swatch |
| `NoteCard` | A plain note on the card ground, six-line clamp, inline edit | counter only when a limit is passed |
| `SwatchChip` | A colour square with its name and value in text | the only non-token fill |
| `FilterChips` | Variants room, style, search, board_type; cap and hide-zero | counts in the accessible name |
| `BoardMessageCard` | The board card in a conversation (shell 69.0B) | sending, sent, no longer shared |
| `EmptyFeed` | Variants empty, end, thin_supply, error, offline | exact copy from prompts 60 and 61 |

Also: `AITag` ("Made with AI", the `wand` icon, bottom-start corner; a kit asset until MB-8), `copy.ts` (every string, keyed by screen), `placeholder.ts` (thumbhash to a data URI), `useReducedMotion` in `src/lib`.

## Conflicts recorded

| Conflict | Resolution | Log |
|---|---|---|
| Palette: TATVA-DESIGN gold and paper vs tokens.json ivory and bronze | tokens.json (06 declares it authoritative; gold fails contrast for text) | D-P1-12 |
| Admin rail: dark ink 206 px (TATVA-DESIGN) vs light 240 px (06 §12.6) | 06 §12.6 | D-P1-13 |
| Tab bar: TATVA-DESIGN "Activity/Leads/Projects" tabs, no indicator vs 06 §12.4 tabs and bronze indicator | 06 §12.4 (MVP navigation) | D-P1-13 |
| A-15 offline copy says actions "wait until you're back" (implies queueing) vs MVP-D-053 (nothing queued) | MVP copy when A-15 is built (P2/P3) | noted |
| A-23 Maintenance has no drawing | Built in the Tatva language: bronze rule, Spectral title, one paragraph, one action | D-P1-14 |
| Phone and code fields: underline composition (TATVA-DESIGN) vs boxed (design kit) | Boxed, as the kit decided | D-P2-08 |
| Tab bar labels at large text: cap at 115 percent (mobile foundations) vs no cap (file 55.2) | Cap, pending the owner (A11Y-49) | D-P2-11 |
| UploadRow wrong-type line offers PDF (kit) vs photos only (D-P5-02) | Photos only until the document variant (P7) | D-P2-10 |
