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
