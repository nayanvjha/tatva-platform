import type { PlanMode } from '../prefs';

/**
 * AHS-P05.1 (doc 23 section 5.4): which regions of the web 3D editor show, and how, for a width
 * class, the person's mode and their access. Pure, so the mapping is tested without a browser
 * (jsdom has no media queries); `editor3d.module.css` only sizes what this decides.
 *
 * Width classes (D-P05.1-02): `wide` above 80rem (1280 px, the 1440 layout), `medium` from 64rem
 * (1024 px) to 80rem, `narrow` below 64rem (the 768 layout). Professional modelling stays on 1024
 * and up (doc 23), so 1024 itself is `medium`. Plan Studio's own body goes to one column at
 * `max-width: 64rem`; this breakpoint is the editor shell's only and lives in its own module.
 */
export type ShellWidth = 'wide' | 'medium' | 'narrow';

/** Pixel edges of the width classes (the CSS module uses the same values in rem). */
export const SHELL_WIDE_MIN_PX = 1281;
export const SHELL_MEDIUM_MIN_PX = 1024;

export function shellWidth(px: number): ShellWidth {
  if (px >= SHELL_WIDE_MIN_PX) return 'wide';
  if (px >= SHELL_MEDIUM_MIN_PX) return 'medium';
  return 'narrow';
}

/** `assistant` is a dock tab only at medium, where Tatva AI has no column of its own. */
export type DockTab = 'history' | 'operations' | 'validation' | 'jobs' | 'assistant';

export interface ShellLayout {
  width: ShellWidth;
  /** The mode the panels follow: the person's mode, except Simple on a narrow screen. */
  panels: PlanMode;
  /** Professional was chosen but the screen is narrow: say "Open on a larger screen". */
  proNeedsLargerScreen: boolean;
  /** `full` at wide; `compact` at medium (shorter labels); `simple` at narrow. */
  toolbar: 'full' | 'compact' | 'simple';
  /** Simple and Professional switch in the toolbar (never at narrow, which is Simple only). */
  modeSwitch: boolean;
  /** Scene hierarchy: Professional only; a docked column at wide, a drawer at medium. */
  scene: 'column' | 'drawer' | 'hidden';
  /** Inspector: a docked column (288 px wide, 240 px medium) or a bottom sheet at narrow. */
  inspector: 'column' | 'sheet';
  /** Bottom dock: tabs at wide and medium; at narrow the checks summary and the Simple tabs sit in
   * the sheet (AHS-P05.8). */
  dock: 'tabs' | 'summary';
  dockTabs: readonly DockTab[];
  /** Tatva AI: a column at the dock's right end (wide), a dock tab (medium), a sheet (narrow). */
  assistant: 'column' | 'tab' | 'sheet' | 'hidden';
  /** The person may edit: false for a viewer or commenter (shows "View only"). */
  editable: boolean;
}

const PRO_TABS: readonly DockTab[] = ['history', 'operations', 'validation', 'jobs'];
/** D-P05.1-03: Simple has no modelling operations or geometry jobs; it keeps changes and checks. */
const SIMPLE_TABS: readonly DockTab[] = ['history', 'validation'];

export function shellLayout({
  width,
  mode,
  viewOnly,
  modeSwitchAvailable,
}: {
  width: ShellWidth;
  /** The person's mode (`PlanMode`, held by `PlanStudioApp`); never written here. */
  mode: PlanMode;
  /** A viewer or commenter on a shared account plan (`projectRoleCan`, `viewOnlyRole`). */
  viewOnly: boolean;
  /** Simple mode exists on this server (`PLAN_STUDIO_SIMPLE`), so the switch can show. */
  modeSwitchAvailable: boolean;
}): ShellLayout {
  const narrow = width === 'narrow';
  // D-P05.1-04: a narrow screen shows the Simple panels without changing the saved mode.
  const panels: PlanMode = narrow ? 'simple' : mode;
  const pro = panels === 'advanced';
  const editable = !viewOnly;
  const tabs = (pro ? PRO_TABS : SIMPLE_TABS).filter(
    // D-P05.1-05: operations change the model, so a view-only person does not see that tab.
    (t) => editable || t !== 'operations',
  );
  const assistant: ShellLayout['assistant'] = !editable
    ? 'hidden'
    : narrow
      ? 'sheet'
      : width === 'medium'
        ? 'tab'
        : 'column';
  return {
    width,
    panels,
    proNeedsLargerScreen: narrow && mode === 'advanced',
    toolbar: narrow ? 'simple' : width === 'medium' ? 'compact' : 'full',
    modeSwitch: !narrow && modeSwitchAvailable,
    scene: !pro ? 'hidden' : width === 'wide' ? 'column' : 'drawer',
    inspector: narrow ? 'sheet' : 'column',
    dock: narrow ? 'summary' : 'tabs',
    // AHS-P05.8: narrow keeps the Simple tabs (History and Validation) inside the sheet.
    dockTabs: assistant === 'tab' ? [...tabs, 'assistant'] : tabs,
    // D-P05.1-05: asking Tatva AI proposes a change, so it is not offered to a view-only person.
    assistant,
    editable,
  };
}
