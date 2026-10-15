# Phase 2 (Design system): implementation record

Specification: `TATVA_DEVELOPMENT_SPECIFICATION_v1.1.md` §2 row P2, §9 steps 1 to 7; component anatomy from `06-TATVA-DESIGN-SYSTEM.md` §12. 1 October 2026.

## Native kit (`apps/mobile/src/components`)

| Group | Components | States covered |
|---|---|---|
| Theme | `theme/index.ts`: semantic colours, status tones (06 §3.6), type roles, space, radius, elevation, component sizes, motion | n/a |
| Layout | `Stack`, `Row`, `Screen`, `TaskScreen`, `StatusScreen` | safe areas, keyboard avoidance |
| Actions | `Button` (primary, secondary, tertiary, destructive, destructive-confirm; sm, md, lg; icon), `IconButton` (plain, on-image, toggle) | pressed, disabled with reason, loading with present participle |
| Inputs | `TextField` (and TextArea), `PhoneField`, `OtpField`, `SearchField`, `Select` (sheet picker, search above 7 options), `Checkbox`, `Radio`, `ChoiceCard`, `Switch` | focus halo, error with message, read-only, counter, saving, locked-on |
| Display | `Card`, `ListRow` (navigation, value, destructive), `Divider`, `Badge`, `VerifiedBadge`, `StatusPill` + `STATUS` map, `Avatar`, `Tag`, `RemovableChip`, `FilterChip`, `Tabs` | pressed, selected, image fallback |
| Overlays | `BottomSheet`, `Dialog`, `ToastProvider` / `useToast` | dismiss rules while submitting, queued toasts announced to screen readers |
| States | `Banner`, `Skeleton` (after 300 ms), `EmptyState`, `ErrorState` (region, page, not available), `OfflineBanner` (A-15), `RestrictedNotice`, `ForceUpdateScreen` (A-16) | |
| Navigation | `TabBar` (`TabIcon`, `tabBarOptions`) | active indicator |
| Brand | App icon and Android adaptive icon from the symbol | |

## Web kit (`apps/web/src/components/ui`)

`Button` / `ButtonLink` (five variants, loading spinner, aria-disabled), `StatusPill`, `Banner`, `Dialog` (native `<dialog>`), `DataTable` (caption, sortable headers with `aria-sort`, row link in the first cell, sticky header and first column, pager, loading, empty, filtered-empty and error states). The admin shell from P1 was fixed for wide content (`minmax(0, 1fr)`) and its top bar now sits above sticky table headers.

## Guards

- Token lint (`scripts/lint-tokens.mjs`), part of `lint` in the app and web: no raw colours, type values, font families, spacing or radii outside the theme; no inline styles in web TSX.
- Tests: app Jest 30 (kit behaviour and states), web Playwright 19 (kit semantics, dialog focus, no sideways overflow, plus P1 host checks).

## Visual QA

Web kit checked in the browser at 1440 and 375 px; fixed: CSP-blocked inline styles on the gallery, page overflow from wide tables, table headers over the top bar, missing loading spinner. The app kit is viewable on a device at Account → "Component kit" in a development build (Expo Go or a dev build); it has not yet been seen on a phone.

## P2.3 kit alignment (16 Oct 2026)

The kit was built on 1 Oct 2026 from the specifications; the design kit was finished on 6 Oct 2026 (`DESIGN/02-DESIGN-SHEETS/src`: controls, content, mobile foundations, admin shell, `_kit.css`, `_kit.js` and the design QA fix round 1). This pass makes the built kits match it. Screens are aligned next (wave 2 of `17-BUILD-ROADMAP/phases/DESIGN-ALIGNMENT-P3-P5.md`); only the PageHeader eyebrows on console pages changed here, because the component's meaning changed.

| # | Item | Status | What changed |
|---|---|---|---|
| 1 | AppBar | Done | New `AppBar`: root (wordmark, at most two trailing icons with badges), back (back, title clamped at two lines, `back={false}` for a first step), modal (close, title, one text action); `trailing` slot for the verification chip or avatar; `scrolled` edge. `TaskScreen` now uses it (back only, no wordmark) with a 32 × 2 rule, optional bronze context line, title-1 title and body lede; new props `progress`, `appBarTitle`, `appBarActions`, `appBarAction`, `onBack`, `footerEdge`, `banner`, `context`. `Screen` carries the root AppBar by default (`appBar` prop, `false` for none) and a `banner` slot |
| 2 | ProgressSteps | Done | New `ProgressSteps` ("Step 2 of 7: Service area", segmented bar, one accessible progressbar) and vertical `Timeline` (done, current, upcoming, blocked). Placed in the app bar with `TaskScreen progress` or `AppBar title={<ProgressSteps />}` |
| 3 | Stepper | Done | New `Stepper`: outline minus and plus named "Decrease {noun}" and "Increase {noun}", disabled at min and max, 88 × 52 typed value, helper, error, disabled |
| 4 | OtpField | Done | Boxed cells 48 × 52, radius 14, gap 8, flexing to 44 (304 at the narrowest, fits the 312 column of a 360 phone); label "6-digit code"; states default, active, filled, verifying, invalid, expired, locked, success with the kit's lines; `state` and `message` props; `invalid` kept |
| 5 | PhoneField | Done | Boxed field, fixed +91 prefix behind a 1 pt rule, small label, optional helper and error, disabled. Paste bug fixed: `normaliseIndianMobile` removes +91, 91, 0 or 0091 before the cut to 10 digits, and the input has no `maxLength`; shown grouped 5 + 5 |
| 6 | TextField and TextArea | Done | Disabled (grey value) distinct from read-only (primary value); `status` validating or success; `action` as a 44 × 44 control; TextArea at least 140; counter beside the error and in danger when over; label gap 8 |
| 7 | Controls and display | Done | Select (disabled with reason, focus edge while open, loading rows, load error with secondary Try again, no-match hint); Checkbox (indeterminate, disabled box and reason); Radio (2 pt ring, disabled, reason); ChoiceCard (picture variant with a 4:5 photograph for A-06, disabled, reason); Switch (disabled with reason, inline error); SearchField (focus, disabled with reason, filter IconButton with count and badge); Avatar (24 without initials, initials 13/14/18/30, loading); Badge (500, padding 8); StatusPill (500, gap 8); VerifiedBadge (500, gap 8); ListRow (disabled reason line, `value`, `badge`, disclosure via `expanded` and the new `Disclosure`); Divider inset 52; Banner (12 × 16, `onDismiss`, kit tone icons); OfflineBanner copy; Toast action 44 × 44; Dialog (`banner` slot, error as a danger banner, `children`, `submittingLabel`, first focus on Cancel when destructive); Skeleton presets `card`, `image`, `row`; ErrorState region retry secondary md (QA-05) with `retrying`; StatusScreen and TaskScreen rules 2 pt; IconButton variants filled, outline, toggled fill, `badge`; UploadRow queued, too large, wrong type (document variant waits for P7) |
| 8 | Status map | Done | Consultation keys removed; added `portfolio.removed`, `document.*`, `conversation.*`, `report.*` (D-P2-09) |
| 9 | Tokens | Done | Display and title-1 tracking set to 0 (mobile and desktop) in `tatva-tokens.json`; `generated.ts` regenerated, reference CSS updated (QA-10, D-P2-06) |
| 10 | Large text | Done | Tab labels capped at 115 percent (`TabLabel`, `maxFontSizeMultiplier` 1.15, D-P2-11). Controls use minimum heights so they grow with text; button labels wrap |
| 11 | Fonts | Done | Embedded with the expo-font config plugin (part of `expo-font`, already in SDK 57; no new dependency), runtime load kept as a fallback (D-P2-07). Not yet checked on a release build |
| 12 | FilterTabs (web) | Done | Underline tabs, small 500, 2 px bronze indicator, neutral count badges, count in the link name |
| 13 | Web OtpField | Done | Six cells over one input, digits only, paste fills, sixth digit calls `onComplete` once, the native states |
| 14 | Web Toast, Tabs, SearchField, Avatar, Skeleton, password toggle, loading label | Done | `ToastProvider`/`useToast` (mounted in AdminShell), `Tabs`, admin `SearchField` (GET form) in the DataTable toolbar, `Avatar`, `Skeleton`, `PasswordField` ("Show password" / "Hide password", aria-pressed), `Button loadingLabel` |
| 15 | PageHeader and shell | Done | Eyebrow is the rail group (`groupFor` in `nav.ts`), no rule on list pages, `ruled` for case pages, `description` slot; top bar 56 high with 40 side padding (20 below 768); page padding 32 top, 48 bottom, gutter 40 and 64 at 1280. DataTable toolbar, table and pager share one bordered box |
| 16 | Console offline banner | Done | `OfflineBanner` under the top bar: warning tone, wifi-off, "You're offline. Actions are disabled until you reconnect." |
| - | Vector logo icons (D-P2-04) | Blocked | No vector master exists |
| - | Palette change (MVP-D-006) | Blocked | Founder decision pending |

Galleries: the app `/dev/kit` and the console `/kit` show every new component and state. Tests: app 130 (78 new in `kit-p23.test.tsx`), web 34 (28 new in `components/ui/kit.test.tsx`, rendered with `react-dom/server` in Vitest). `pnpm check` green on 16 Oct 2026.

Not done here: the kit is still not seen on a physical phone (P2.3 row 22), and the screens still use the old copy and layouts until wave 2.
