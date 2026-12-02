'use client';

/*
 * Screen 2 "Workspace (project)" in 02-SCREEN-SPECS.md: the three-zone grid at 1024 px and up
 * (settings column with its own scroll and the sticky Generate footer, canvas, context panel), and
 * below 1024 px canvas first with settings in a drawer (a bottom sheet below 768 px) and the context
 * in a second drawer. Drawers: focus moves in, Escape closes, focus returns to the opener, and the
 * rest of the page is inert while one is open.
 */

import { Icon } from '@tatva/icons/web';
import Link from 'next/link';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { t } from './workspace-copy';
import { WORKSPACE_PATH } from './paths';
import styles from './workspace.module.css';

export const NARROW_QUERY = '(max-width: 63.99rem)';
export const DESKTOP_QUERY = '(min-width: 80rem)';

/** A media query as state; the server snapshot is "no match" (wide layout CSS still applies). */
export function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (on) => {
      if (typeof window === 'undefined' || !window.matchMedia) return () => undefined;
      const m = window.matchMedia(query);
      m.addEventListener('change', on);
      return () => m.removeEventListener('change', on);
    },
    () =>
      typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(query).matches : false,
    () => false,
  );
}

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), textarea:not([disabled]), select, [tabindex]:not([tabindex="-1"])';

export function WorkspaceShell({
  title,
  saved,
  settings,
  generate,
  canvas,
  context,
  banner,
  modeKey,
  settingsLabel,
  contextRequest = 0,
}: {
  title: ReactNode;
  saved?: string | null;
  settings: ReactNode;
  generate: ReactNode;
  canvas: ReactNode;
  /** The context panel (versions, details); null when there is nothing to show yet. */
  context: ReactNode | null;
  /** A page-wide note above the canvas (offline, refresh stopped). */
  banner?: ReactNode;
  /** ARD 09: a new mode (region edit opened or closed) closes the drawers below 1280 px. */
  modeKey?: string;
  /** AI3-14: the left column's name (the Studio layout calls it "Project"); default "Settings". */
  settingsLabel?: string;
  /** AI3-14: a new number opens the context panel (a project step that opens Spec or Checks). */
  contextRequest?: number;
}) {
  const leftLabel = settingsLabel ?? t('ws.shell.settings');
  const narrow = useMedia(NARROW_QUERY);
  const desktop = useMedia(DESKTOP_QUERY);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [contextOpen, setContextOpen] = useState(false);
  const settingsToggle = useRef<HTMLButtonElement>(null);
  const contextToggle = useRef<HTMLButtonElement>(null);
  const settingsRef = useRef<HTMLElement>(null);
  const contextRef = useRef<HTMLElement>(null);
  const opener = useRef<HTMLElement | null>(null);

  // The context panel is open on a desktop and closed below 1280 px; drawers close when widened.
  const [seen, setSeen] = useState({
    desktop: false,
    narrow: false,
    mode: modeKey,
    req: contextRequest,
  });
  if (
    seen.desktop !== desktop ||
    seen.narrow !== narrow ||
    seen.mode !== modeKey ||
    seen.req !== contextRequest
  ) {
    setSeen({ desktop, narrow, mode: modeKey, req: contextRequest });
    if (seen.desktop !== desktop || seen.mode !== modeKey) setContextOpen(desktop);
    if (!narrow || seen.mode !== modeKey) setSettingsOpen(false);
    if (seen.req !== contextRequest) {
      setSettingsOpen(false);
      setContextOpen(true);
    }
  }

  const settingsDrawer = narrow && settingsOpen;
  const contextDrawer = !desktop && contextOpen && context !== null;
  const anyDrawer = settingsDrawer || (narrow && contextDrawer);

  const closeAll = useCallback(() => {
    setSettingsOpen(false);
    if (!desktop) setContextOpen(false);
    const back = opener.current;
    opener.current = null;
    // Focus goes back to the button that opened the drawer.
    setTimeout(() => back?.focus(), 0);
  }, [desktop]);

  // Focus moves into an opened drawer; Escape closes it.
  useEffect(() => {
    const panel = settingsDrawer ? settingsRef.current : contextDrawer ? contextRef.current : null;
    if (!panel) return;
    const first = panel.querySelector<HTMLElement>(FOCUSABLE);
    first?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeAll();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [settingsDrawer, contextDrawer, closeAll]);

  const openSettings = () => {
    opener.current = settingsToggle.current;
    setSettingsOpen(true);
  };
  const toggleContext = () => {
    if (contextOpen) return closeAll();
    opener.current = contextToggle.current;
    setContextOpen(true);
  };

  const inertBackground = anyDrawer ? true : undefined;
  const contextClass = [
    styles.context,
    !desktop && !narrow ? styles.contextOverlay : '',
    !contextOpen ? styles.drawerClosed : '',
  ].join(' ');

  return (
    <div
      className={`${styles.app} ${
        context === null ? styles.appSolo : !contextOpen ? styles.appRail : ''
      }`}
      data-tatva-theme="workspace"
    >
      <a className={styles.skip} href="#ws-canvas">
        {t('ws.canvas.label')}
      </a>
      <header className={styles.topbar} inert={inertBackground}>
        <Link href={WORKSPACE_PATH} className={styles.back}>
          <Icon name="back" size={20} />
          <span className={styles.backText}>{t('ws.shell.back')}</span>
        </Link>
        <div className={styles.titleField}>{title}</div>
        {saved ? (
          <span className={styles.saved} role="status" aria-live="polite">
            {saved}
          </span>
        ) : null}
        <button
          ref={settingsToggle}
          type="button"
          className={`${styles.iconButton} ${styles.settingsToggle}`}
          aria-expanded={settingsDrawer}
          aria-controls="ws-settings"
          onClick={openSettings}
        >
          <Icon name="filters" size={20} />
          <span>{leftLabel}</span>
        </button>
        {context !== null && narrow ? (
          <button
            ref={contextToggle}
            type="button"
            className={styles.iconButton}
            aria-expanded={contextOpen}
            aria-controls="ws-context"
            aria-label={contextOpen ? t('ws.shell.context_close') : t('ws.shell.context_open')}
            onClick={toggleContext}
          >
            <Icon name="panel-right-open" size={20} />
          </button>
        ) : null}
      </header>

      {anyDrawer ? (
        <button
          type="button"
          className={styles.scrim}
          aria-hidden="true"
          tabIndex={-1}
          onClick={closeAll}
        />
      ) : null}

      <aside
        id="ws-settings"
        ref={settingsRef}
        aria-label={leftLabel}
        className={`${styles.settings} ${narrow && !settingsOpen ? styles.drawerClosed : ''}`}
        inert={narrow && contextDrawer ? true : undefined}
        role={settingsDrawer ? 'dialog' : undefined}
        aria-modal={settingsDrawer ? true : undefined}
      >
        <div className={styles.drawerHead}>
          <h2 className="t-title-3">{leftLabel}</h2>
          <button
            type="button"
            className={styles.iconButton}
            aria-label={t('ws.shell.settings_close')}
            onClick={closeAll}
          >
            <Icon name="close" size={20} />
          </button>
        </div>
        {settings}
      </aside>

      {generate !== null ? (
        <div className={styles.gen} inert={inertBackground}>
          {generate}
        </div>
      ) : null}

      <main
        id="ws-canvas"
        className={styles.canvas}
        aria-label={t('ws.canvas.label')}
        tabIndex={-1}
        inert={inertBackground}
      >
        {banner ? <div className={styles.notes}>{banner}</div> : <div />}
        {canvas}
      </main>

      {context !== null ? (
        <>
          {!narrow && !contextOpen ? (
            <div className={styles.rail}>
              <button
                ref={contextToggle}
                type="button"
                className={styles.iconButton}
                aria-expanded={false}
                aria-controls="ws-context"
                aria-label={t('ws.shell.context_open')}
                onClick={toggleContext}
              >
                <Icon name="panel-right-open" size={20} />
              </button>
            </div>
          ) : null}
          <aside
            id="ws-context"
            ref={contextRef}
            aria-label={t('ws.shell.context')}
            className={contextClass}
            inert={settingsDrawer ? true : undefined}
            role={contextDrawer && narrow ? 'dialog' : undefined}
            aria-modal={contextDrawer && narrow ? true : undefined}
          >
            <div className={styles.contextHead}>
              <h2 className="visually-hidden">{t('ws.shell.context')}</h2>
              <button
                type="button"
                className={styles.iconButton}
                aria-label={t('ws.shell.context_close')}
                onClick={() => {
                  if (desktop) {
                    opener.current = null;
                    setContextOpen(false);
                  } else closeAll();
                }}
              >
                <Icon name="panel-right-close" size={20} />
              </button>
            </div>
            {context}
          </aside>
        </>
      ) : null}
    </div>
  );
}
