'use client';

import {
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  Expand,
  Eye,
  FileText,
  FileX,
  Lock,
  Maximize,
  RotateCw,
  ShieldAlert,
  WifiOff,
  X,
  ZoomIn,
  ZoomOut,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { RECORDED_VIEW, VIEWER_COPY } from './copy';
import { Tag } from './Parts';
import styles from './verification.module.css';

export const ZOOM_MIN = 50;
export const ZOOM_MAX = 400;
export const ZOOM_STEP = 25;
const PAN_STEP = 40;

/** The next zoom level in 25 steps between 50 and 400 percent. */
export function stepZoom(zoom: number, dir: 1 | -1): number {
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, zoom + dir * ZOOM_STEP));
}

/** A quarter turn clockwise; a view setting only, the stored file never changes. */
export const turn = (deg: number) => (deg + 90) % 360;

export type ViewerState =
  | 'image'
  | 'loading'
  | 'scanning'
  | 'blocked'
  | 'expired'
  | 'failed'
  | 'unsupported'
  | 'offline'
  | 'reason'
  | 'deleted'
  | 'none';

export interface ViewerDocument {
  id: string;
  /** "Business proof: GST certificate". */
  title: string;
  /** "Replaced Sat 3 Oct 2026" on a new copy. */
  tag?: string | null;
  /** "Type: GST certificate · GSTIN ending 01Z5 · uploaded ... · file check: clean". */
  facts?: string | null;
}

const MESSAGE: Partial<Record<ViewerState, { icon: LucideIcon | 'spin'; text: string }>> = {
  loading: { icon: 'spin', text: VIEWER_COPY.loading },
  scanning: { icon: 'spin', text: VIEWER_COPY.scanning },
  blocked: { icon: ShieldAlert, text: VIEWER_COPY.blocked },
  expired: { icon: Lock, text: VIEWER_COPY.expired },
  failed: { icon: CircleAlert, text: VIEWER_COPY.failed },
  unsupported: { icon: FileX, text: VIEWER_COPY.unsupported },
  offline: { icon: WifiOff, text: VIEWER_COPY.offline },
  reason: { icon: Lock, text: VIEWER_COPY.reason },
  deleted: { icon: FileX, text: VIEWER_COPY.deleted },
  none: { icon: FileText, text: VIEWER_COPY.none },
};

/** States where the document was opened, so the recorded-view notice applies. */
const RECORDED: ViewerState[] = ['image', 'expired', 'reason'];

function ViewButton({
  icon: Icon,
  label,
  disabled = false,
  onClick,
}: {
  icon: LucideIcon;
  label: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className={styles.vbtn}
      aria-label={label}
      aria-disabled={disabled || undefined}
      onClick={disabled ? undefined : onClick}
    >
      <Icon size={20} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />
    </button>
  );
}

function Spinner() {
  return <span className={styles.spin} aria-hidden="true" />;
}

/**
 * The private document viewer (ADM-24 x-view, prompt 35.1) on the viewer ground. Top strip:
 * the document name (with a Tag on a replaced copy), previous, "N of M", next. Canvas: the
 * photo contained and never cropped. Strip: zoom out, the level, zoom in, fit, rotate, open
 * full size, and the photo pager when a document has a second photo (D-P7-06). Then the
 * recorded-view notice and the facts row. Zoom runs 50 to 400 in 25 steps; above fit, drag and
 * the arrow keys pan; double click toggles fit and 200; `+`, `-`, `r`, `[` and `]` work on
 * the focused viewer (D-P7-27). View settings reset when the document or photo changes.
 * Messages replace the canvas: loading, still scanning, blocked, link expired (with Reload),
 * load failure (Try again), unsupported, offline, reason asked again (Give reason), removed,
 * and nothing selected. Every open is a new `GET /admin/files/{id}` made by the host.
 */
export function DocumentViewer({
  document: doc,
  state,
  src,
  alt,
  position,
  photo,
  onPrevious,
  onNext,
  onReload,
  onRetry,
  onGiveReason,
  onImageError,
  idleNotice = null,
  short = false,
}: {
  document: ViewerDocument | null;
  state: ViewerState;
  /** The signed link for the photo; without one the kit draws a placeholder. */
  src?: string | null;
  alt?: string;
  /** Index (0-based) and count of the case's documents. */
  position: { index: number; total: number };
  /** The photo pager inside one document: index (0-based) and count, when count > 1. */
  photo?: { index: number; total: number; onPrevious: () => void; onNext: () => void };
  onPrevious: () => void;
  onNext: () => void;
  onReload?: () => void;
  onRetry?: () => void;
  onGiveReason?: () => void;
  onImageError?: () => void;
  /** With nothing selected on a decided case: "Opening a document ... is still a recorded read." */
  idleNotice?: string | null;
  short?: boolean;
}) {
  const [zoom, setZoom] = useState(100);
  const [rotation, setRotation] = useState(0);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [full, setFull] = useState(false);
  const viewKey = `${doc?.id ?? 'none'}:${photo?.index ?? 0}`;
  const [shownKey, setShownKey] = useState(viewKey);
  if (shownKey !== viewKey) {
    setShownKey(viewKey);
    setZoom(100);
    setRotation(0);
    setPan({ x: 0, y: 0 });
  }
  const live = state === 'image';
  const message = MESSAGE[state];
  const title = state === 'none' || !doc ? 'Documents' : doc.title;
  const count =
    state === 'none' ? `0 of ${position.total}` : `${position.index + 1} of ${position.total}`;

  function onKey(e: KeyboardEvent<HTMLElement>) {
    if (e.key === '[') onPrevious();
    else if (e.key === ']') onNext();
    if (!live) return;
    if (e.key === '+' || e.key === '=') setZoom((z) => stepZoom(z, 1));
    else if (e.key === '-') setZoom((z) => stepZoom(z, -1));
    else if (e.key === 'r') setRotation(turn);
    else if (zoom > 100 && e.key.startsWith('Arrow')) {
      e.preventDefault();
      const d = {
        ArrowLeft: [PAN_STEP, 0],
        ArrowRight: [-PAN_STEP, 0],
        ArrowUp: [0, PAN_STEP],
        ArrowDown: [0, -PAN_STEP],
      }[e.key];
      if (d) setPan((p) => ({ x: p.x + d[0]!, y: p.y + d[1]! }));
    } else return;
  }

  const canvas = (big: boolean) => (
    <Canvas
      big={big}
      short={short}
      live={live}
      zoom={zoom}
      rotation={rotation}
      pan={pan}
      onPan={setPan}
      onToggleZoom={() => {
        setZoom((z) => (z === 100 ? 200 : 100));
        setPan({ x: 0, y: 0 });
      }}
      onKey={onKey}
      label={doc ? `${doc.title}, ${count}` : 'Documents'}
    >
      {live ? (
        src ? (
          // eslint-disable-next-line @next/next/no-img-element -- a short-lived private link, never optimised or cached
          <img src={src} alt={alt ?? doc?.title ?? ''} onError={onImageError} />
        ) : (
          <span
            className={styles.docPlaceholder}
            role="img"
            aria-label="Private document, drawn as a placeholder"
          >
            <FileText size={24} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />
            <span>Document image (private)</span>
          </span>
        )
      ) : message ? (
        <span className={styles.vmsg} role={state === 'loading' ? 'status' : undefined}>
          {message.icon === 'spin' ? (
            <Spinner />
          ) : (
            <message.icon size={24} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />
          )}
          <span>{message.text}</span>
          {state === 'expired' && onReload ? <Ghost onClick={onReload}>Reload</Ghost> : null}
          {state === 'failed' && onRetry ? <Ghost onClick={onRetry}>Try again</Ghost> : null}
          {state === 'reason' && onGiveReason ? (
            <Ghost onClick={onGiveReason}>Give reason</Ghost>
          ) : null}
        </span>
      ) : null}
    </Canvas>
  );

  const controls = (
    <>
      <ViewButton
        icon={ZoomOut}
        label="Zoom out"
        disabled={!live || zoom <= ZOOM_MIN}
        onClick={() => setZoom((z) => stepZoom(z, -1))}
      />
      <span className={styles.zoom} aria-live="polite">
        <span className="visually-hidden">Zoom level </span>
        {zoom}%
      </span>
      <ViewButton
        icon={ZoomIn}
        label="Zoom in"
        disabled={!live || zoom >= ZOOM_MAX}
        onClick={() => setZoom((z) => stepZoom(z, 1))}
      />
      <ViewButton
        icon={Maximize}
        label="Fit"
        disabled={!live}
        onClick={() => {
          setZoom(100);
          setPan({ x: 0, y: 0 });
        }}
      />
      <ViewButton
        icon={RotateCw}
        label="Rotate 90 degrees clockwise"
        disabled={!live}
        onClick={() => setRotation(turn)}
      />
    </>
  );

  const pager =
    photo && photo.total > 1 ? (
      <>
        <ViewButton
          icon={ChevronLeft}
          label="Previous page"
          disabled={photo.index === 0}
          onClick={photo.onPrevious}
        />
        <span className={styles.viewCount}>{`Page ${photo.index + 1} of ${photo.total}`}</span>
        <ViewButton
          icon={ChevronRight}
          label="Next page"
          disabled={photo.index >= photo.total - 1}
          onClick={photo.onNext}
        />
      </>
    ) : null;

  const noticeText = RECORDED.includes(state)
    ? RECORDED_VIEW
    : state === 'none' && idleNotice
      ? idleNotice
      : null;
  const notice = noticeText ? (
    <p className={styles.notice}>
      <Eye size={16} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />
      <span>{noticeText}</span>
    </p>
  ) : null;

  const top = (
    <div className={styles.viewTop}>
      <span className={styles.viewTitle}>
        {title}
        {doc?.tag && state !== 'none' ? <Tag dark>{doc.tag}</Tag> : null}
      </span>
      <ViewButton
        icon={ChevronLeft}
        label="Previous document"
        disabled={state === 'none' || position.index === 0}
        onClick={onPrevious}
      />
      <span className={styles.viewCount}>{count}</span>
      <ViewButton
        icon={ChevronRight}
        label="Next document"
        disabled={state === 'none' || position.index >= position.total - 1}
        onClick={onNext}
      />
    </div>
  );

  return (
    <section className={styles.view} aria-label="Viewer">
      <div className={styles.viewDark}>
        {top}
        {canvas(false)}
        <div className={styles.strip}>
          {controls}
          <FullSizeButton disabled={!live} onOpen={() => setFull(true)} />
          {pager}
        </div>
        {notice}
      </div>
      {doc?.facts && state !== 'loading' && state !== 'none' ? (
        <p className={styles.viewFacts}>{doc.facts}</p>
      ) : null}
      <FullSize open={full} onClose={() => setFull(false)} title={title} count={count}>
        {canvas(true)}
        <div className={styles.fullFoot}>
          {notice}
          <div className={styles.strip}>{controls}</div>
        </div>
      </FullSize>
    </section>
  );
}

function Ghost({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" className={styles.ghost} onClick={onClick}>
      {children}
    </button>
  );
}

/** The canvas: holds the transform through the CSS object model (no style attributes). */
function Canvas({
  big,
  short,
  live,
  zoom,
  rotation,
  pan,
  onPan,
  onToggleZoom,
  onKey,
  label,
  children,
}: {
  big: boolean;
  short: boolean;
  live: boolean;
  zoom: number;
  rotation: number;
  pan: { x: number; y: number };
  onPan: (p: { x: number; y: number }) => void;
  onToggleZoom: () => void;
  onKey: (e: KeyboardEvent<HTMLElement>) => void;
  label: string;
  children: ReactNode;
}) {
  const page = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; px: number; py: number } | null>(null);
  useEffect(() => {
    const el = page.current;
    if (!el) return;
    el.style.transform = live
      ? `translate(${pan.x}px, ${pan.y}px) scale(${zoom / 100}) rotate(${rotation}deg)`
      : '';
  }, [live, zoom, rotation, pan]);
  const zoomed = live && zoom > 100;
  return (
    <div
      className={`${styles.canvas} ${short && !big ? styles.canvasShort : ''}`}
      data-zoomed={zoomed || undefined}
      tabIndex={0}
      role="group"
      aria-label={label}
      aria-roledescription="document viewer"
      onKeyDown={onKey}
      onDoubleClick={live ? onToggleZoom : undefined}
      onPointerDown={(e) => {
        if (!zoomed) return;
        drag.current = { x: e.clientX, y: e.clientY, px: pan.x, py: pan.y };
        e.currentTarget.setPointerCapture?.(e.pointerId);
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (d) onPan({ x: d.px + e.clientX - d.x, y: d.py + e.clientY - d.y });
      }}
      onPointerUp={() => {
        drag.current = null;
      }}
    >
      <div ref={page} className={styles.page}>
        {children}
      </div>
    </div>
  );
}

function FullSizeButton({ disabled, onOpen }: { disabled: boolean; onOpen: () => void }) {
  return <ViewButton icon={Expand} label="Open full size" disabled={disabled} onClick={onOpen} />;
}

/**
 * The full-size modal on the same dark ground (native <dialog>): Esc closes it and focus
 * returns to "Open full size".
 */
function FullSize({
  open,
  onClose,
  title,
  count,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  count: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const opener = useRef<Element | null>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      opener.current = document.activeElement;
      d.showModal();
    } else if (!open && d.open) {
      d.close();
      (opener.current as HTMLElement | null)?.focus?.();
    }
  }, [open]);
  return (
    <dialog
      ref={ref}
      className={styles.full}
      aria-label={`${title}, full size`}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      {open ? (
        <>
          <div className={styles.viewTop}>
            <span className={styles.viewTitle}>{title}</span>
            <span className={styles.viewCount}>{count}</span>
            <ViewButton icon={X} label="Close full size" onClick={onClose} />
          </div>
          {children}
        </>
      ) : null}
    </dialog>
  );
}
