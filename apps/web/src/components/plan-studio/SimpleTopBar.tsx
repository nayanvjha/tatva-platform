'use client';

import { Redo2, Undo2 } from 'lucide-react';
import type { Ref } from 'react';
import { ModeSwitch } from './ModeSwitch';
import type { PlanMode } from './prefs';
import { ProjectMenu, type ProjectMenuEntry } from './ProjectMenu';
import { SimpleMenu, type SimpleMenuItem } from './SimpleMenu';
import { SAVE_COPY, SaveExplainer } from './SaveNotice';
import styles from './studio.module.css';

/**
 * BF-060 requirement 4: the simple workspace's save words in one place. BF-080 landed first and
 * its wording ("Saved on this device only", D-BF-0805) is kept; a failed save shows the reason
 * from `savePlan` instead, until the next save works.
 */
export const SIMPLE_SAVE_TEXT = {
  saving: SAVE_COPY['save.saving'],
  saved: SAVE_COPY['save.device'],
} as const;

/** BF-060: the top bar's words, by their BF-010 copy deck key. */
export const TOP_COPY = {
  'top.undo': 'Undo',
  'top.redo': 'Redo',
  'top.view_2d': '2D',
  'top.view_3d': '3D',
  'top.view_aria': 'Plan view',
  'top.drawings': 'Get drawings',
  'top.project': 'Project',
  'top.name_aria': 'Plan name',
  'top.menu': 'Menu',
  // BF-140 (section 7 item 2): shown only where sharing works (web sign-in available here).
  'top.share': 'Share',
} as const;

export type SimpleView = '2d' | '3d';

/**
 * BF-060 requirement 3: the simple workspace's plain top bar, in this order: the project name,
 * the save status in words, Undo, Redo, 2D or 3D, "Get drawings", "Project" and "Advanced
 * editing". No Render (it does not work yet). BF-140: "Share" shows only when sharing works here
 * (`onShare` given); for a plan saved only in this browser it opens the short card instead.
 */
export function SimpleTopBar({
  name,
  onRename,
  nameRef,
  saveText,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  view,
  onView,
  can3d,
  onGetDrawings,
  canGetDrawings,
  menuEntries,
  onModeChange,
  modeSwitchRef,
  compactMenu,
  onShare,
  shareRef,
}: {
  name: string;
  /** `set_name`; the engine keeps its 80 character limit. */
  onRename: (name: string) => void;
  nameRef?: Ref<HTMLInputElement>;
  saveText: string;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  view: SimpleView;
  onView: (view: SimpleView) => void;
  can3d: boolean;
  onGetDrawings: () => void;
  canGetDrawings: boolean;
  menuEntries: readonly ProjectMenuEntry[];
  onModeChange: (mode: PlanMode) => void;
  modeSwitchRef?: Ref<HTMLButtonElement>;
  /**
   * BF-062 (D-BF-0620): under 768 px the bar keeps the name, Undo and "Menu" only; these are the
   * menu's buttons (Redo, 2D or 3D, Get drawings, Read my plan as a list, project entries and
   * Advanced editing). Absent: the full BF-060 bar.
   */
  compactMenu?: readonly SimpleMenuItem[];
  /** BF-140: opens "Share your home plan"; absent, no Share button (sharing does not work here). */
  onShare?: () => void;
  shareRef?: Ref<HTMLButtonElement>;
}) {
  const nameField = (
    <input
      ref={nameRef}
      className={styles.nameInput}
      defaultValue={name}
      key={name}
      aria-label={TOP_COPY['top.name_aria']}
      title={compactMenu ? name : undefined}
      maxLength={80}
      onBlur={(e) => {
        const v = e.target.value;
        if (v.trim() && v !== name) onRename(v);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
      }}
    />
  );
  const undoButton = (
    <button
      type="button"
      className={styles.btn}
      title="Undo (Ctrl or Cmd + Z)"
      disabled={!canUndo}
      onClick={onUndo}
    >
      <Undo2 size={16} aria-hidden="true" /> {TOP_COPY['top.undo']}
    </button>
  );
  if (compactMenu)
    return (
      <header
        className={`${styles.topbar} ${styles.simpleTopbar} ${styles.simpleTopbarCompact}`}
        data-testid="simple-top-bar"
        data-compact="true"
      >
        {nameField}
        {/* The save words stay announced while they sit in the menu. */}
        <span className={styles.srOnly} role="status">
          {saveText}
        </span>
        {undoButton}
        <SimpleMenu
          ref={modeSwitchRef}
          label={TOP_COPY['top.menu']}
          items={compactMenu}
          header={
            <span className={`${styles.saveStatus} ${styles.saved}`}>
              <SaveExplainer label={saveText} />
            </span>
          }
        />
      </header>
    );
  return (
    <header className={`${styles.topbar} ${styles.simpleTopbar}`} data-testid="simple-top-bar">
      <input
        ref={nameRef}
        className={styles.nameInput}
        defaultValue={name}
        key={name}
        aria-label={TOP_COPY['top.name_aria']}
        maxLength={80}
        onBlur={(e) => {
          const v = e.target.value;
          if (v.trim() && v !== name) onRename(v);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
      />
      <span className={`${styles.saveStatus} ${styles.saved}`} role="status">
        <SaveExplainer label={saveText} />
      </span>
      <span className={styles.spacer} />
      <span className={styles.group}>
        <button
          type="button"
          className={styles.btn}
          title="Undo (Ctrl or Cmd + Z)"
          disabled={!canUndo}
          onClick={onUndo}
        >
          <Undo2 size={16} aria-hidden="true" /> {TOP_COPY['top.undo']}
        </button>
        <button
          type="button"
          className={styles.btn}
          title="Redo (Shift + Ctrl or Cmd + Z)"
          disabled={!canRedo}
          onClick={onRedo}
        >
          <Redo2 size={16} aria-hidden="true" /> {TOP_COPY['top.redo']}
        </button>
      </span>
      <span className={styles.seg} role="group" aria-label={TOP_COPY['top.view_aria']}>
        {(
          [
            ['2d', TOP_COPY['top.view_2d']],
            ['3d', TOP_COPY['top.view_3d']],
          ] as const
        ).map(([v, label]) => (
          <button
            key={v}
            type="button"
            className={`${styles.btn} ${view === v ? styles.active : ''}`}
            aria-pressed={view === v}
            disabled={v === '3d' && !can3d}
            onClick={() => onView(v)}
          >
            {label}
          </button>
        ))}
      </span>
      <button
        type="button"
        className={styles.btn}
        onClick={onGetDrawings}
        disabled={!canGetDrawings}
      >
        {TOP_COPY['top.drawings']}
      </button>
      {onShare ? (
        <button
          ref={shareRef}
          type="button"
          className={styles.btn}
          onClick={onShare}
          data-testid="simple-share"
        >
          {TOP_COPY['top.share']}
        </button>
      ) : null}
      <ProjectMenu label={TOP_COPY['top.project']} entries={menuEntries} />
      <ModeSwitch ref={modeSwitchRef} mode="simple" onSwitch={onModeChange} />
    </header>
  );
}
