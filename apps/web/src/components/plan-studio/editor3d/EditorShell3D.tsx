'use client';

import { Icon } from '@tatva/icons/web';
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { ModeSwitch } from '../ModeSwitch';
import type { PlanMode } from '../prefs';
import studio from '../studio.module.css';
import { DOCK_TAB_EMPTY, DOCK_TAB_LABEL, SHELL_COPY } from './copy';
import styles from './editor3d.module.css';
import { shellLayout, shellWidth, type DockTab, type ShellWidth } from './layout';

/** The width class of the window now, kept up to date on resize. */
export function useShellWidth(): ShellWidth {
  const read = (): ShellWidth =>
    typeof window === 'undefined' ? 'wide' : shellWidth(window.innerWidth);
  const [width, setWidth] = useState<ShellWidth>(read);
  useEffect(() => {
    const update = () => setWidth(read());
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);
  return width;
}

/**
 * AHS-P05.1 (doc 23 section 5.4): the web 3D editor workspace around Plan Studio's one `View3D`,
 * shown only while `editor_3d` is on and the plan is in 3D. Regions: a 48 px toolbar, the scene
 * column (Professional), the viewport, the inspector, the bottom dock (History, Operations,
 * Validation, Jobs) and the Tatva AI column. The panels are frames with honest empty states that
 * later parts fill (AHS-P05.2 to P05.10); every button here does what it says today.
 *
 * The viewer is passed in (`viewport`), never imported, so there is no second 3D viewer. The mode
 * is the editor's `PlanMode`; the shell never writes it.
 */
export function EditorShell3D({
  mode,
  modeSwitchAvailable,
  onModeChange,
  viewOnly,
  onBack,
  viewport,
  hud,
  width: widthProp,
}: {
  mode: PlanMode;
  /** `PLAN_STUDIO_SIMPLE` is on, so the person can switch between Simple and Professional. */
  modeSwitchAvailable: boolean;
  onModeChange?: (mode: PlanMode) => void;
  /** A viewer or commenter on a shared plan: "View only", and no edit affordances. */
  viewOnly: boolean;
  /** Back to the 2D plan (the same editor, the same undo history). */
  onBack: () => void;
  /** The editor's own `View3D`. */
  viewport: ReactNode;
  /** The 3D hints and view presets the editor already shows over the view. */
  hud?: ReactNode;
  /** For tests: the width class (otherwise read from the window). */
  width?: ShellWidth;
}) {
  const measured = useShellWidth();
  const layout = shellLayout({
    width: widthProp ?? measured,
    mode,
    viewOnly,
    modeSwitchAvailable: modeSwitchAvailable && Boolean(onModeChange),
  });
  const ids = useId();
  const [sceneShown, setSceneShown] = useState(true);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [askOpen, setAskOpen] = useState(false);
  const [dockOpen, setDockOpen] = useState(true);
  const [tabChoice, setTab] = useState<DockTab>('history');
  const tab = layout.dockTabs.includes(tabChoice) ? tabChoice : (layout.dockTabs[0] ?? 'history');
  const sceneOpener = useRef<HTMLButtonElement>(null);
  const askOpener = useRef<HTMLButtonElement>(null);
  const drawerRef = useRef<HTMLElement>(null);
  const askRef = useRef<HTMLElement>(null);
  const tabRefs = useRef(new Map<DockTab, HTMLButtonElement>());

  // A drawer or sheet takes focus when it opens; closing it gives focus back to its opener.
  useEffect(() => {
    if (drawerOpen) drawerRef.current?.focus();
  }, [drawerOpen]);
  useEffect(() => {
    if (askOpen) askRef.current?.focus();
  }, [askOpen]);
  const closeDrawer = () => {
    setDrawerOpen(false);
    sceneOpener.current?.focus();
  };
  const closeAsk = () => {
    setAskOpen(false);
    askOpener.current?.focus();
  };
  const hideScene = () => {
    setSceneShown(false);
    // The toolbar's "Scene" button replaces the column; focus goes to it, not to the page top.
    requestAnimationFrame(() => sceneOpener.current?.focus());
  };
  const drawerKey = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return;
    e.stopPropagation();
    closeDrawer();
  };
  /** The full-screen Tatva AI sheet keeps Tab inside it, and Escape closes it. */
  const askKey = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      closeAsk();
      return;
    }
    if (e.key !== 'Tab') return;
    const items = [...e.currentTarget.querySelectorAll<HTMLElement>('button:not([disabled])')];
    if (items.length === 0) return;
    const first = items[0]!;
    const last = items[items.length - 1]!;
    const active = document.activeElement;
    if (e.shiftKey && (active === first || active === e.currentTarget)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && active === last) {
      e.preventDefault();
      first.focus();
    }
  };
  const onTabKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    const i = layout.dockTabs.indexOf(tab);
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!step || i < 0) return;
    e.preventDefault();
    const next = layout.dockTabs[(i + step + layout.dockTabs.length) % layout.dockTabs.length]!;
    setTab(next);
    tabRefs.current.get(next)?.focus();
  };

  const sceneColumn = layout.scene === 'column' && sceneShown;
  const sceneButton = layout.scene === 'drawer' || (layout.scene === 'column' && !sceneShown);
  const sceneBody = <p className={styles.empty}>{SHELL_COPY.sceneEmpty}</p>;
  const inspectorBody = (
    <>
      <p className={styles.empty}>{SHELL_COPY.inspectorEmpty}</p>
      <button type="button" className={studio.btn} onClick={onBack}>
        {SHELL_COPY.inspectorAction}
      </button>
    </>
  );
  const assistantBody = (
    <>
      <p className={styles.empty}>{SHELL_COPY.assistantEmpty}</p>
      <button type="button" className={studio.btn} onClick={onBack}>
        {SHELL_COPY.assistantAction}
      </button>
    </>
  );

  return (
    <div
      className={styles.shell}
      role="region"
      aria-label={SHELL_COPY.region}
      data-testid="editor3d-shell"
      data-width={layout.width}
      data-panels={layout.panels}
      data-dock={layout.dock === 'tabs' ? (dockOpen ? 'open' : 'collapsed') : 'summary'}
    >
      <header className={styles.toolbar} aria-label={SHELL_COPY.toolbar}>
        <button type="button" className={studio.btn} onClick={onBack}>
          {SHELL_COPY.back}
        </button>
        <div className={styles.segment} role="group" aria-label={SHELL_COPY.viewGroup}>
          <button type="button" className={studio.btn} aria-pressed={false} onClick={onBack}>
            {SHELL_COPY.view2d}
          </button>
          <button type="button" className={studio.btn} aria-pressed={true}>
            {SHELL_COPY.view3d}
          </button>
        </div>
        {sceneButton ? (
          <button
            ref={sceneOpener}
            type="button"
            className={studio.btn}
            aria-expanded={layout.scene === 'drawer' ? drawerOpen : false}
            aria-controls={layout.scene === 'drawer' ? `${ids}-scene` : undefined}
            onClick={() => (layout.scene === 'drawer' ? setDrawerOpen(true) : setSceneShown(true))}
          >
            {SHELL_COPY.sceneOpen}
          </button>
        ) : null}
        <span className={styles.grow} />
        {!layout.editable ? (
          <span
            className={styles.viewOnly}
            data-testid="editor3d-view-only"
            title={SHELL_COPY.viewOnlyHint}
          >
            <Icon name="locked" size={16} />
            <span>{SHELL_COPY.viewOnly}</span>
          </span>
        ) : null}
        {layout.assistant === 'sheet' ? (
          <button
            ref={askOpener}
            type="button"
            className={studio.btn}
            aria-expanded={askOpen}
            aria-controls={`${ids}-ask`}
            onClick={() => setAskOpen(true)}
          >
            {SHELL_COPY.askOpen}
          </button>
        ) : null}
        {layout.modeSwitch && onModeChange ? (
          <ModeSwitch mode={mode} onSwitch={onModeChange} />
        ) : null}
      </header>

      {layout.proNeedsLargerScreen ? (
        <p className={styles.notice} role="status" data-testid="editor3d-larger-screen">
          <Icon name="status-info" size={16} />
          <span>{SHELL_COPY.largerScreen}</span>
        </p>
      ) : null}

      <div className={styles.body} data-scene={sceneColumn ? 'column' : 'none'}>
        {sceneColumn ? (
          <aside className={styles.panel} aria-label={SHELL_COPY.sceneTitle} data-region="scene">
            <h2 className={styles.panelTitle}>{SHELL_COPY.sceneTitle}</h2>
            {sceneBody}
            <button type="button" className={studio.btn} onClick={hideScene}>
              {SHELL_COPY.sceneHide}
            </button>
          </aside>
        ) : null}
        <main className={styles.viewport} aria-label="3D view" data-region="viewport">
          {viewport}
          {hud ? <div className={styles.hud}>{hud}</div> : null}
        </main>
        {layout.inspector === 'column' ? (
          <aside
            className={styles.panel}
            aria-label={SHELL_COPY.inspectorTitle}
            data-region="inspector"
          >
            <h2 className={styles.panelTitle}>{SHELL_COPY.inspectorTitle}</h2>
            {inspectorBody}
          </aside>
        ) : null}
        {layout.scene === 'drawer' && drawerOpen ? (
          <aside
            ref={drawerRef}
            id={`${ids}-scene`}
            tabIndex={-1}
            className={`${styles.panel} ${styles.drawer}`}
            aria-label={SHELL_COPY.sceneTitle}
            data-region="scene"
            onKeyDown={drawerKey}
          >
            <h2 className={styles.panelTitle}>{SHELL_COPY.sceneTitle}</h2>
            {sceneBody}
            <button type="button" className={studio.btn} onClick={closeDrawer}>
              {SHELL_COPY.sceneClose}
            </button>
          </aside>
        ) : null}
      </div>

      {layout.dock === 'tabs' ? (
        <section className={styles.dock} aria-label={SHELL_COPY.dockTitle} data-region="dock">
          <div className={styles.dockMain}>
            <div className={styles.dockBar}>
              <div role="tablist" aria-label={SHELL_COPY.dockTitle} className={styles.tabs}>
                {layout.dockTabs.map((t) => (
                  <button
                    key={t}
                    ref={(el) => {
                      if (el) tabRefs.current.set(t, el);
                      else tabRefs.current.delete(t);
                    }}
                    type="button"
                    role="tab"
                    id={`${ids}-tab-${t}`}
                    aria-selected={t === tab}
                    aria-controls={`${ids}-panel`}
                    tabIndex={t === tab ? 0 : -1}
                    className={styles.tab}
                    onClick={() => {
                      setTab(t);
                      setDockOpen(true);
                    }}
                    onKeyDown={onTabKey}
                  >
                    {DOCK_TAB_LABEL[t]}
                  </button>
                ))}
              </div>
              <button
                type="button"
                className={studio.btn}
                aria-expanded={dockOpen}
                aria-controls={`${ids}-panel`}
                onClick={() => setDockOpen((o) => !o)}
              >
                {dockOpen ? SHELL_COPY.dockCollapse : SHELL_COPY.dockExpand}
              </button>
            </div>
            <div
              id={`${ids}-panel`}
              role="tabpanel"
              aria-labelledby={`${ids}-tab-${tab}`}
              className={styles.dockPanel}
              hidden={!dockOpen}
            >
              <p className={styles.empty}>{DOCK_TAB_EMPTY[tab]}</p>
              {tab === 'assistant' ? (
                <button type="button" className={studio.btn} onClick={onBack}>
                  {SHELL_COPY.assistantAction}
                </button>
              ) : null}
            </div>
          </div>
          {layout.assistant === 'column' ? (
            <aside
              className={styles.assistant}
              aria-label={SHELL_COPY.assistantTitle}
              data-region="assistant"
              hidden={!dockOpen}
            >
              <h2 className={styles.panelTitle}>{SHELL_COPY.assistantTitle}</h2>
              {assistantBody}
            </aside>
          ) : null}
        </section>
      ) : (
        <section
          className={styles.sheet}
          aria-label={SHELL_COPY.inspectorTitle}
          data-region="sheet"
        >
          <h2 className={styles.panelTitle}>{SHELL_COPY.inspectorTitle}</h2>
          {inspectorBody}
          <p className={styles.summary} data-region="checks-summary">
            {SHELL_COPY.checksSummary}
          </p>
        </section>
      )}

      {layout.assistant === 'sheet' && askOpen ? (
        <section
          ref={askRef}
          id={`${ids}-ask`}
          tabIndex={-1}
          className={styles.askSheet}
          role="dialog"
          aria-modal="true"
          aria-label={SHELL_COPY.assistantTitle}
          data-region="assistant"
          onKeyDown={askKey}
        >
          <div className={styles.dockBar}>
            <h2 className={styles.panelTitle}>{SHELL_COPY.assistantTitle}</h2>
            <button type="button" className={studio.btn} onClick={closeAsk}>
              {SHELL_COPY.askClose}
            </button>
          </div>
          {assistantBody}
        </section>
      ) : null}
    </div>
  );
}

export default EditorShell3D;
