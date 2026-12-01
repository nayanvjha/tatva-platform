'use client';

/*
 * Canvas (02-SCREEN-SPECS 4.1): the source photo, the selected concept or version, fitted with
 * `object-fit: contain` on the sunken ground so the burned-in "Made with Tatva AI" mark is never cropped.
 * Zoom 1x to 4x (buttons, `+`, `-`, `0`, Ctrl plus wheel), pan by drag or arrow keys while zoomed,
 * double click fits. Compare shows `CompareSlider` (imported from Wall Studio) with the original
 * photo as before. Each image has its own loading skeleton, error note and "Load again".
 */

import { AI_PICTURE_LEVEL } from '@tatva/contracts';
import { Icon } from '@tatva/icons/web';
import { OutputLevelBadge } from '@tatva/ui-web';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Skeleton } from '@/components/ui/Skeleton';
import { CompareSlider } from '@/components/wall-studio/CompareSlider';
import { t } from './workspace-copy';
import styles from './workspace.module.css';

export interface CanvasImage {
  src: string;
  alt: string;
  /** AI chip on generated pictures (`ws.canvas.ai_chip`), none on the member's own photo. */
  ai: 'ai_image' | 'ai_edit' | null;
}

const MIN = 1;
const MAX = 4;
const STEP = 0.5;
const PAN = 40;

const useIsoLayout = typeof window === 'undefined' ? useEffect : useLayoutEffect;

export function DesignCanvas({
  image,
  before,
  compare,
  empty,
  overlay,
  below,
  editor,
}: {
  image: CanvasImage | null;
  /** The original photo, for compare. */
  before: string | null;
  compare: boolean;
  /** Shown when there is no image (photo intake, samples, not set up). */
  empty?: ReactNode;
  /** Over the image: the stage indicator or a state panel. */
  overlay?: ReactNode;
  /** Under the image: result actions and the concept strip. */
  below?: ReactNode;
  /**
   * ARD 09: region edit mode. The mask editor draws its own stage (the base picture with the mask
   * layer) and its tools in place of the zoomable picture.
   */
  editor?: ReactNode;
}) {
  if (editor) return <>{editor}</>;
  if (!image)
    return (
      <>
        <div className={styles.stage}>
          {empty}
          {overlay}
        </div>
        <div>{below}</div>
      </>
    );
  return (
    <>
      <div className={styles.stage}>
        {compare && before ? (
          <CompareSlider
            before={before}
            after={image.src}
            afterAlt={image.alt}
            labels={{
              before: t('ws.compare.before'),
              after: t('ws.compare.after'),
              slider: t('ws.compare.slider'),
              beforeAlt: t('ws.canvas.original'),
            }}
            help={null}
          />
        ) : (
          <ZoomImage key={image.src} image={image} />
        )}
        {image.ai ? (
          <span className={styles.aiChip}>
            <Icon name="ai" px={14} />
            {image.ai === 'ai_edit' ? t('ws.canvas.ai_edit_chip') : t('ws.canvas.ai_chip')}
          </span>
        ) : null}
        {overlay}
      </div>
      {image.ai ? (
        // W1.01: every Tatva AI picture in the workspace viewer is level 1.
        <OutputLevelBadge level={1} reason={AI_PICTURE_LEVEL.output_level_reason} />
      ) : null}
      <div>{below}</div>
    </>
  );
}

function ZoomImage({ image }: { image: CanvasImage }) {
  const viewport = useRef<HTMLDivElement>(null);
  const img = useRef<HTMLImageElement>(null);
  const drag = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null);
  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [load, setLoad] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [attempt, setAttempt] = useState(0);

  const zoomTo = (next: number) => {
    const s = Math.min(MAX, Math.max(MIN, next));
    setScale(s);
    if (s === MIN) setOffset({ x: 0, y: 0 });
  };
  const fit = () => zoomTo(MIN);

  // The transform is set through the CSSOM (allowed under the nonce CSP), not a style attribute.
  useIsoLayout(() => {
    if (img.current)
      img.current.style.transform = `translate(${offset.x}px, ${offset.y}px) scale(${scale})`;
  }, [scale, offset, load]);

  // Ctrl plus wheel zooms; a plain wheel scrolls the page as usual.
  useEffect(() => {
    const el = viewport.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      setScale((s) => {
        const next = Math.min(MAX, Math.max(MIN, s + (e.deltaY < 0 ? STEP : -STEP)));
        if (next === MIN) setOffset({ x: 0, y: 0 });
        return next;
      });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const zoomed = scale > MIN;
  return (
    <>
      <div
        ref={viewport}
        className={styles.canvasViewport}
        data-zoomed={zoomed}
        tabIndex={0}
        role="group"
        aria-label={image.alt}
        onKeyDown={(e) => {
          if (e.ctrlKey || e.metaKey || e.altKey) return;
          if (e.key === '+' || e.key === '=') zoomTo(scale + STEP);
          else if (e.key === '-' || e.key === '_') zoomTo(scale - STEP);
          else if (e.key === '0') fit();
          else if (zoomed && e.key.startsWith('Arrow')) {
            const dx = e.key === 'ArrowLeft' ? PAN : e.key === 'ArrowRight' ? -PAN : 0;
            const dy = e.key === 'ArrowUp' ? PAN : e.key === 'ArrowDown' ? -PAN : 0;
            setOffset((o) => ({ x: o.x + dx, y: o.y + dy }));
          } else return;
          e.preventDefault();
        }}
        onDoubleClick={fit}
        onPointerDown={(e) => {
          if (!zoomed) return;
          drag.current = { x: e.clientX, y: e.clientY, ox: offset.x, oy: offset.y };
          e.currentTarget.setPointerCapture?.(e.pointerId);
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d) return;
          setOffset({ x: d.ox + e.clientX - d.x, y: d.oy + e.clientY - d.y });
        }}
        onPointerUp={() => {
          drag.current = null;
        }}
        onPointerCancel={() => {
          drag.current = null;
        }}
      >
        {load === 'loading' ? <Skeleton variant="image" /> : null}
        {load === 'failed' ? (
          <div className={styles.empty} role="alert">
            <p>{t('ws.canvas.image_failed')}</p>
            <button
              type="button"
              className={styles.iconButton}
              onClick={() => {
                setLoad('loading');
                setAttempt((a) => a + 1);
              }}
            >
              {t('ws.canvas.image_retry')}
            </button>
          </div>
        ) : null}
        {/* A private image through the API (cookie, then a signed redirect); never next/image. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          key={attempt}
          ref={img}
          className={styles.canvasImage}
          src={image.src}
          alt={image.alt}
          draggable={false}
          hidden={load === 'failed'}
          onLoad={() => setLoad('ready')}
          onError={() => setLoad('failed')}
        />
      </div>
      <div className={styles.canvasControls}>
        <button
          type="button"
          className={styles.iconButton}
          aria-label={t('ws.canvas.zoom_out')}
          disabled={!zoomed}
          onClick={() => zoomTo(scale - STEP)}
        >
          <Icon name="zoom-out" size={20} />
        </button>
        <button
          type="button"
          className={styles.iconButton}
          aria-label={t('ws.canvas.zoom_in')}
          disabled={scale >= MAX}
          onClick={() => zoomTo(scale + STEP)}
        >
          <Icon name="zoom-in" size={20} />
        </button>
        <button
          type="button"
          className={styles.iconButton}
          aria-label={t('ws.canvas.zoom_reset')}
          disabled={!zoomed}
          onClick={fit}
        >
          <Icon name="fullscreen" size={20} />
        </button>
      </div>
    </>
  );
}
