# Tatva component inventory and migration map

Written 24 Nov 2026 for prompt G-01 in `docs/00_MASTER_PLAN.md`. Planning only: no code changed by this document. Parent: `docs/04_DESIGN_SYSTEM.md` section 14. Evidence: the code audit of 24 Nov 2026 (design audit sections 2 and 6, web audit section 6). Paths are under `apps/web/src/components/` (web) and `apps/mobile/src/components/` (phone) unless stated. Counts are from `grep` on non-test files; "component" counts are estimates (exported capitalised functions).

## 1. The parallel sets today

| # | Set | Where | Size | Uses the shared web kit? |
|---|---|---|---|---|
| 1 | Console kit | `ui/` (16 tsx, 8 CSS modules per the design audit; 25 files, 1,692 lines per the web audit, counting helpers), `states/`, `admin/` | 68 exported components across `ui/`, `states/`, `admin/`, `public/` | It is the kit: 88 of 119 console files import it |
| 2 | Public shell | `public/`, `app/site/*`, `public.module.css`, `.t-*` classes in `globals.css` | 56 tsx under `app/site` | 2 of 56 files |
| 3 | Plan Studio kit | `plan-studio/` (197 tsx with sub-folders), `studio.module.css` 4,542 lines | 129 exported components | 0 of 117 files |
| 4 | AI workspace scoped kit | `ai-workspace/` (24 files), `wall-studio/`, `ai-helpers/`, scoped theme `[data-tatva-theme="workspace"]` | 6,555 + 2,036 + 4,003 lines | 7 of 14, 4 of 7, 8 of 10 files |
| 5 | Marketing site | separate repo `tatva-website` (Vite, Tailwind v4, own `ui/Icon.tsx`) | not measured here | No; does not consume `@tatva/tokens` |
| Phone | Root primitives plus ten feature kits | `components/*.tsx` (38 root files, 74 exports) and `*Kit.tsx` in `ai/`, `ai-workspace/`, `canvas/`, `discovery/`, `editor/`, `messaging/`, `notifications/` (two), `safety/`, `verification/` | 263 files, 391 exports | n/a (separate platform) |

Target: one web kit `packages/ui-web`, one phone kit `packages/ui-native`, same component and prop names, shared prop types in `packages/ui-types`, icons from `packages/icons` (all proposed, G-01 and G-02).

## 2. Primitives by surface

"None" means the audit found no component of that kind on that surface. Target names are the proposed kit names, identical on web and phone unless the platform column says otherwise.

| Kind | Console | Public web | Plan Studio | AI workspace | Phone | Target | Migration action |
|---|---|---|---|---|---|---|---|
| Button | `Button`, `ButtonLink`, `button-class.ts`; variants primary, secondary, tertiary, destructive; sizes sm, md | Shell link classes | `.btn` (6 definitions), `.btnPrimary`, `.btnLg`, `.btnGhost`, `.ghost`; imports `button-class.ts` 0 times | `ui/Button` in some files, local classes elsewhere | `Button`; adds destructive-confirm, sizes sm, md, lg, `reason` line, `trailingIcon`, pressed scale | `Button` (variants primary, secondary, tertiary, destructive, on-image; sizes sm, md, lg, xl) | Extend web `Button` to the phone's states and sizes; replace Studio `.btn*` classes; add web pressed state |
| Icon button | None dedicated | None | `.tool`, `.toolActive` classes | Local | `IconButton` (plain, on-image, filled, outline; `selected`, `badge`; 44 by 44) | `IconButton` | Port phone API to web; Studio tool rails use it with size 32 and tooltips |
| Text input | `Field`, `TextAreaField`, `PasswordField`, `OtpField`, `SearchField`, `Stepper` | Few forms; `SearchField` (GET) | Own fields in `studio.module.css`; `NoteField`, `TypedEntry`, `ColumnSizeEntry` | `ui/Field` in part | `TextField`, `PhoneField`, `OtpField`, `SearchField`, `Stepper`, `FieldMessage` | `TextField`, `TextArea`, `PhoneField`, `OtpField`, `SearchField`, `Stepper`, `MeasurementField` (new: value plus unit) | Align web names with phone (`Field` becomes `TextField`, alias kept); Studio entries become `MeasurementField` |
| Select | `SelectField` on native `<select>` | None | Own dropdowns | Local | `Select` (sheet-based, `loading`, `loadError`, `noMatchHint`) | `Select` (native on web) and `Listbox` (searchable popover on web, sheet on phone) | Add web `Listbox`; keep native select for simple forms |
| Choice | `CheckboxField`, `Switch` | None | Local toggles | Local | `Checkbox`, `Radio`, `ChoiceCard`, `Switch` | `Checkbox`, `Radio`, `ChoiceCard`, `Switch`, `SegmentedControl` (new) | Add web `Radio`, `ChoiceCard`; `ModeSwitch` becomes `SegmentedControl` |
| Dialog | `Dialog` on native `<dialog>`, `alertdialog` for destructive | None | `Modal`, `ExportDialog`, `GetDrawingsDialog` | `ExportDialog`, `ShareDialog` | `Dialog` (`banner`, `secondary`, `hideCancel`, `submittingLabel`) | `Dialog` | Studio `Modal` and feature dialogs compose kit `Dialog`; radius 8 |
| Sheet | None | None | Panels only | `ContextPanel` | `BottomSheet` (`notice`, `tabletPanel`) | `Sheet` (bottom on phone, side on web) | Add web side `Sheet`; inspectors and detail panels use it below 1024 |
| Popover | None | None | Local positioned panels | Local | n/a | `Popover` | New primitive under `Menu`, `Listbox`, colour pickers |
| Tooltip | None; 175 `title=` attributes, 1 `role="tooltip"` (`verification/Parts.tsx`) | `title=` | `title=` | `title=` | n/a | `Tooltip` (web only) | New; codemod `title=` on icon buttons into `IconButton` labels |
| Menu and context menu | None | None | `ContextMenu` (`role="menu"`), `SimpleMenu`, `ProjectMenu` | Local | `OverflowMenu` (`safety/`), `ComposerMenu` (`messaging/`), `TileMenu` (`community/`) | `Menu` (with `ContextMenu` trigger mode; sheet on phone) | Fold the three Studio menus and three phone menus into one API |
| Toast | `ToastProvider`, `useToast`, `ToastView`, `toastAfterNavigation` (22 files) | None | `UndoToast`, `SaveNotice` | `ui/Toast` | `Toast`, `ToastProvider`, `useToast` (50 files) | `Toast` with optional action | `UndoToast` becomes a toast with an Undo action; `SaveNotice` becomes a status indicator in the top bar |
| Banner | `Banner` (38 files) | None | Local notices | Local | `Banner` (95 files) | `Banner` | Keep; align props |
| Tabs | `Tabs`, `FilterTabs` | None | `ModeSwitch` | Local | `Tabs<T>`, `FilterChip` | `Tabs`, `FilterChip`, `SegmentedControl` | `FilterTabs` becomes `Tabs` with counts |
| Avatar and status | `Avatar`, `StatusPill`, `DataStateLabel`, `Skeleton` | `ProfileHeader` | Local pills (`ChecksPill`) | Local | `Avatar`, `Badge`, `VerifiedBadge`, `StatusPill`, `Tag`, `SampleTag`, `RemovableChip`, `FilterChip` | `Avatar`, `Badge`, `VerifiedBadge`, `StatusPill`, `Tag`, `Chip` | Port phone set to web; `ChecksPill` composes `StatusPill` |
| Text | `.t-*` CSS classes | `.t-*` classes | Own sizes; 26 raw sizes in `spatial-index.module.css` | `.t-*` | `Text` with `role` prop | `Text` on both (web keeps `.t-*` classes underneath) | Add web `Text`; remove raw sizes |
| Image container | Plain `<img>` | Plain `<img>`, `WorkGrid`, `ProjectGallery` | `PlanThumb`, picture frames | `ConceptStrip`, `PhotoIntake`, `DesignCanvas`, `CompareSlider` | `CroppedImage`, `ImageGrid`, `UploadTile`, `ImageViewer`, `IdeaTile`, `BoardCard`, `MasonryGrid` | `ImageFrame` (ratio, focal point, thumbhash), `ImageViewer`, `CompareSlider`, `MasonryGrid`, `UploadTile` | New `ImageFrame` both sides; RN `Image` (38 files) moves to `expo-image` |
| Empty state | `EmptyState` (1 file), `PageState` (16), `DataStateLabel` | None | Local | Local | `EmptyState` (26 files), `EmptyFeed`, `Placeholder` | `EmptyState` (first use, no results) | New anatomy without icon circle; `PageState` and `EmptyFeed` compose it |
| Error state | `NotAvailable` (11 files), `PageState` | `not-found.tsx` (5) | Local | Local | `ErrorState` (50 files), `CrashScreen`, `StatusScreen`, `ForceUpdateScreen` | `ErrorState` | Port `ErrorState` to web with reference code line |
| Not set up yet | `NotAvailable`, `RoleLocked`, `OnlineOnly` | `NotAvailable` | Local | Local | `NotSetUp`, `RestrictedNotice`, `AppStatusGate` | `NotSetUp`, `PermissionNotice` | Rename web `NotAvailable` to `NotSetUp` (alias kept); split permission cases into `PermissionNotice` |
| Loading | `Skeleton` (12 files), 3 `@keyframes spin` | None | `TimingReadout`, local spinners | Local | `Skeleton` presets (47 files), `GenerationProgress`, `AiProcessingReview` | `Skeleton`, `Spinner` (buttons only), `JobProgress` | One spinner; `GenerationProgress` becomes `JobProgress` on both |
| Offline | `OfflineBanner`, `useOnline` | None | None | None | `OfflineBanner`, `useOffline`, `useOfflineGate` | `OfflineBanner`, `useOnline` | Name the hook the same on both |
| Data table | `DataTable` (53 console files) | None | `BoqView`, `EstimateView` tables | None | n/a | `DataTable` (web) | Keep; BOQ and estimate tables use it |
| Shell and navigation | `AdminShell` (240 rail, drawer under 1024), `PageHeader`, `IdleWarning` | `PublicShell`, `Wordmark` (PNG) | `SimpleTopBar`, `SimpleWorkspace`, `LeftPanel`, `Inspector`, `LayersPanel`, `LevelBar` | `WorkspaceShell`, `WorkspaceFrame` | `Screen`, `TaskScreen`, `PushedScreen`, `AppBar`, `FloatingTabBar`, `Stack`, `Row` | `AppShell` (console sidebar), `SiteShell` (public top nav), `StudioShell` (tool rail, panels, top bar 48), phone shells unchanged | Studio and AI workspace share `StudioShell`; `Wordmark` uses the G-02 SVG |
| Lists | `DataTable`, local rows | Local | `ChecksList`, `LayersPanel` rows | `VersionList` | `RowGroup`, `ListRow`, `Disclosure`, `Divider`, `Card` | `ListRow`, `Disclosure`, `Divider` | Port to web; `Card` keeps radius 0 or 8 per rules |
| Shortcuts | None | None | `ShortcutSheet` with a registry | None | n/a | `ShortcutSheet` and a shared shortcut registry | Lift out of Plan Studio for canvas and workspace |
| Gallery | `console/(app)/kit` (214 lines) | Covered by `PublicKit.tsx` in the console kit | None | None | `dev/kit.tsx` (1,013 lines) | Both galleries kept, one per kit | Every new primitive added to both galleries |

## 3. Phone feature kits

| Kit | What it holds (from file names) | Action |
|---|---|---|
| `ai/AiKit` | AI flows: room photos, before and after, briefs | Generic parts move to `ui-native`; AI-specific parts stay in `ai/` as feature components |
| `ai-workspace/ws-kit` | Workspace theme wrappers (`workspaceColor`) | Becomes the theme scope prop on `ui-native` components |
| `canvas/CanvasKit` | Masonry, idea tiles, swatches, sample swatches (6 raw hex with lint ignore) | `MasonryGrid`, `IdeaTile`, `SwatchChip` move to `ui-native`; swatch hex values stay as user data |
| `discovery/DiscoveryKit` | Discovery tiles, `TradeMarks` | Tiles use `ImageFrame`; trade monograms per ICON_SPECIFICATION section 13 |
| `editor/EditorKit` | Board canvas toolbar and sheets | Toolbar uses `IconButton` and `Icon`; stays feature code |
| `messaging/MessagingKit` | Bubbles, composer, `ComposerMenu` | `ComposerMenu` becomes `Menu` |
| `notifications/NotificationKit` and `NotificationsKit` | Two kits for one feature | Merge into one; rows use `ListRow` |
| `safety/SafetyKit` | Report and block, `OverflowMenu` | `OverflowMenu` becomes `Menu` |
| `verification/VerificationKit` | Upload rows, ID fields, references | `UploadRow` moves to `ui-native`; ID fields stay feature code |

## 4. Order and measures

Order follows `04_DESIGN_SYSTEM.md` section 14: freeze, move web `ui/` to `packages/ui-web`, add missing primitives, apply new tokens in the kits, then migrate console, public web, AI workspace and Wall Studio, Plan Studio (with the `spatial-index.module.css` rewrite), phone, and finally retire the marketing site under D-G-01.

Measures for each step (all from `grep`, reported in the step's record):

- Share of component files importing the kit, per surface (today: console 88 of 119, public 2 of 56, Plan Studio 0 of 117, AI workspace 7 of 14).
- Token lint problems on `apps/web/src` (today 146; 130 in `spatial-index.module.css`).
- Count of local primitives by name (`Modal`, `ContextMenu`, `SimpleMenu`, `UndoToast`, `.btn` classes, `OverflowMenu`, `ComposerMenu`, `TileMenu`): target 0.
- Count of `title=` attributes used as tooltips (today 175): target 0 on icon buttons.
- Count of files importing Lucide (today 100 web, 170 phone): target 0 outside `packages/icons/src/legacy`, then 0.
