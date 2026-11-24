# Web primitive migration list (G-01)

Written 24 Nov 2026 by G-01. Every local button, menu, dialog or toast that is not yet on `@tatva/ui-web`, with the prompt that owns its move and a risk word. The ESLint freeze rule (`tatva-kit/no-new-primitive` in the root `eslint.config.mjs`) warns on any new file of that kind outside the kit; the files below are its legacy list. Remove a row (and its entry in the freeze list) when it moves.

Risk words: **low** (no pinned behaviour, few call sites), **medium** (pinned by unit or Playwright tests, or many call sites), **high** (pinned keyboard behaviour or a recorded decision).

## Moved by G-01

| File | Now | Notes |
|---|---|---|
| `apps/web/src/components/plan-studio/Modal.tsx` | Thin wrapper over kit `DialogFrame` | Keeps the Studio classes; call sites unchanged |
| `apps/web/src/components/plan-studio/ContextMenu.tsx` | Thin wrapper over kit `MenuSurface` | Same keys as DS-029, plus type-ahead; items keep `data-menu`; looks like the kit menu now |
| `apps/web/src/components/plan-studio/UndoToast.tsx` | Thin wrapper over kit `ActionToast` | 8 s, waits on hover and focus, `data-testid="undo-toast"` kept |
| `apps/web/src/components/ui/*`, `states/*` | Moved into `packages/ui-web/src/{ui,states}` | Old paths re-export; `kit.test.tsx` stays in the web app |
| `apps/web/src/components/plan-studio/spatial-index.module.css` | On `--tv-*` tokens | 136 token lint problems to 0 |

## Not moved: remaining local primitives

| File or classes | Kind | Owner prompt | Risk | Why not in G-01 |
|---|---|---|---|---|
| `apps/web/src/components/plan-studio/SimpleMenu.tsx` | Phone menu sheet | G-22 (Plan editor), as kit `Sheet` (bottom) | high | It is a bottom sheet of plain buttons with toggle pairs by recorded decision D-BF-0620 ("not an ARIA menu"); a kit `Menu` would change pinned keyboard behaviour. Needs a bottom-sheet mode on the kit `Sheet` |
| `apps/web/src/components/plan-studio/ProjectMenu.tsx` | Project menu | G-22 | medium | Pinned by Plan Studio e2e (project entries); move after the Sheet bottom mode exists |
| `apps/web/src/components/plan-studio/SaveNotice.tsx` | Save status | G-12 / G-22 | medium | Becomes a top-bar status indicator, not a toast (04 section 11) |
| `apps/web/src/components/plan-studio/ModeSwitch.tsx` | View switch | G-22 | medium | Target is kit `SegmentedControl`; pinned by plan-modes e2e at phone and desktop |
| `apps/web/src/components/plan-studio/ShortcutSheet.tsx` | Shortcut dialog | G-12 | low | Lift the shortcut registry system-wide with the kit `DialogFrame` |
| `studio.module.css` `.btn`, `.btnPrimary`, `.btnGhost`, `.btnLg`, `.ghost`, `.tool`, `.toolActive`, `.iconBtn` | Buttons and tool buttons | G-22 (Plan Studio screens), G-12 (shared studio shell) | high | Used by about 117 Plan Studio files and pinned by many Playwright projects; swap screen by screen with `Button` and `IconButton` (size 32 with tooltips on tool rails) |
| `apps/web/src/components/plan-studio/ExportDialog.tsx` | Export dialog | G-15 (TD-36) | medium | One export dialog for Plan, Canvas and AI workspace |
| `apps/web/src/components/ai-workspace/ExportDialog.tsx` | Export dialog | G-15 (TD-36) | medium | As above |
| `apps/web/src/components/plan-studio/share/ShareDialog.tsx` | Share dialog | G-15 (TD-36) | medium | One share dialog |
| `apps/web/src/components/ai-workspace/ShareDialog.tsx` | Share dialog | G-15 (TD-36) | medium | As above |
| `apps/web/src/components/plan-studio/GetDrawingsDialog.tsx` | Dialog | G-23 (exports) | low | Composes kit `DialogFrame` when exports move |
| `apps/web/src/components/plan-studio/account/ConflictDialog.tsx`, `MoveToAccountDialog.tsx` | Dialogs | G-22 | low | Compose kit `Dialog` |
| `apps/web/src/components/plan-studio/review/ReportDialog.tsx` | Dialog | G-22 | low | Compose kit `Dialog` |
| AI workspace local buttons and panels (`workspace.module.css`, `ContextPanel.tsx`, `StylePicker.tsx`) | Buttons, panels | G-12 | medium | Moves to `IconButton`, `Menu`, `Sheet`, `SegmentedControl`, `ImageFrame` with the workspace upgrade |
| Wall Studio locals (`wall-studio/wall.module.css`, `CompareSlider.tsx` inline style) | Buttons, slider | G-12 (CompareSlider), G-26 (WallStart leftover) | low | Slider position should move to CSSOM like the kit |
| Console dialogs: `AreaDialogs.tsx`, `RecordDialogs.tsx`, `RemovalDialogs.tsx`, `StudioDialogs.tsx`, `LibraryDialogs.tsx`, `StyleDialogs.tsx`, `ReasonDialog.tsx`, `DecisionDialogs.tsx` | Dialogs | G-25 (admin workspace) | low | Already compose the kit `Dialog`; only the file names match the freeze pattern |
| `apps/web/src/app/console/(app)/kit/DialogDemo.tsx` | Gallery demo | none (gallery) | low | Gallery file |
| Phone: `Button.tsx`, `IconButton.tsx`, `boards/DeleteBoardDialog.tsx`, `community/TileMenu.tsx`, `messaging/ComposerMenu.tsx`, `safety/OverflowMenu.tsx` | Phone primitives | phone kit follow-up (`packages/ui-native`, after G-08) | medium | Out of scope for G-01; shared prop types are in `@tatva/ui-web/types` |
| 35 `title=` attributes on DOM elements (and about 385 `title` props on components) | Tooltips | G-03 (public), G-12 (studio), G-22 (plan) | low | Codemod icon buttons to `IconButton` labels screen by screen |

## Phone follow-ups recorded here

- Phone gutter 20 to 16 px (`layout.gutter.compact`): not changed by G-01; `layout.margin.compact` 16 exists for the grid. Owner: G-08 or a phone kit follow-up.
