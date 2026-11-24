'use client';

/*
 * ARD 07 (prompt 07 E.14 and G): the style cards. Auto first with its description, then the styles
 * from `GET /workspace/styles` in the order the API sends, each with 3 to 5 swatch dots (one group
 * named by `swatch_label`, "Ivory, teak brown, brass"), the display name and two material words.
 * Selected: a gold-deep line around the light card and a tick (gold is a line here, never text on a
 * light ground). Loading: six skeleton cards. Failed: "Styles did not load" with Retry; Auto still
 * works. One radio group with roving focus and arrow keys, like the other settings rows.
 */

import type { WorkspaceStyleItem, WorkspaceStyleList } from '@tatva/contracts';
import { Check } from 'lucide-react';
import { useId, useRef, useState, type KeyboardEvent } from 'react';
import { t } from './workspace-copy';
import { slugWords } from './workspace-model';
import styles from './workspace.module.css';

export interface StyleLoad {
  state: 'loading' | 'ready' | 'failed';
  items: WorkspaceStyleItem[];
  /** Auto's words from the API (null until the list arrives). */
  auto: WorkspaceStyleList['auto'] | null;
}

/** How many styles show before "Show all styles" (Auto is always shown). */
export const STYLE_FIRST = 6;
const SKELETONS = 6;

interface Card {
  value: string | null;
  name: string;
  item: WorkspaceStyleItem | null;
}

export function StylePicker({
  load,
  value,
  onChange,
  onRetry,
  readingDone,
  disabled,
}: {
  load: StyleLoad;
  /** `settings.style_id`: the chosen item's id, null for Auto. */
  value: string | null;
  onChange: (id: string | null) => void;
  onRetry: () => void;
  /** Whether the room reading has finished (Auto then picks from what was seen). */
  readingDone: boolean;
  disabled: boolean;
}) {
  const ids = useId();
  const [all, setAll] = useState(false);
  const refs = useRef<(HTMLButtonElement | null)[]>([]);

  const cards: Card[] = [
    { value: null, name: load.auto?.label ?? t('ws.settings.auto'), item: null },
    ...load.items.map((s) => ({ value: s.id, name: s.display_name, item: s })),
  ];
  const chosenAt = cards.findIndex((c) => c.value === value);
  // The chosen style is never hidden behind "Show all styles".
  const showAll = all || chosenAt > STYLE_FIRST;
  const shown = showAll ? cards : cards.slice(0, STYLE_FIRST + 1);
  const at = Math.max(
    0,
    shown.findIndex((c) => c.value === value),
  );

  const move = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const step =
      e.key === 'ArrowRight' || e.key === 'ArrowDown'
        ? 1
        : e.key === 'ArrowLeft' || e.key === 'ArrowUp'
          ? -1
          : 0;
    const to = e.key === 'Home' ? 0 : e.key === 'End' ? shown.length - 1 : null;
    if (!step && to === null) return;
    e.preventDefault();
    const next = to ?? (i + step + shown.length) % shown.length;
    refs.current[next]?.focus();
    if (!disabled) onChange(shown[next]!.value);
  };

  const autoChosen = value === null;

  return (
    <>
      <div
        role="radiogroup"
        aria-label={t('ws.style.title')}
        aria-describedby={autoChosen ? `${ids}-auto` : undefined}
        aria-disabled={disabled || undefined}
        aria-busy={load.state === 'loading' || undefined}
        className={styles.styleGrid}
        data-style-picker=""
      >
        {shown.map((c, i) => {
          const checked = i === at;
          const nameId = `${ids}-n${i}`;
          const swatchId = `${ids}-s${i}`;
          const descId = `${ids}-d${i}`;
          return (
            <button
              key={c.value ?? 'auto'}
              ref={(el) => {
                refs.current[i] = el;
              }}
              type="button"
              role="radio"
              aria-checked={checked}
              aria-labelledby={nameId}
              aria-describedby={c.item ? `${swatchId} ${descId}` : descId}
              tabIndex={checked ? 0 : -1}
              className={styles.styleCard}
              data-style={c.item?.slug ?? 'auto'}
              onClick={() => !disabled && onChange(c.value)}
              onKeyDown={(e) => move(e, i)}
            >
              {c.item ? (
                <span
                  id={swatchId}
                  role="img"
                  aria-label={c.item.swatch_label}
                  className={styles.swatchRow}
                  data-swatch=""
                >
                  {c.item.swatch.map((hex, k) => (
                    <span
                      key={`${hex}-${k}`}
                      className={styles.swatchDot}
                      style={{ backgroundColor: hex }}
                    />
                  ))}
                </span>
              ) : null}
              <span className={styles.styleName}>
                <span id={nameId}>{c.name}</span>
                {checked ? (
                  <Check
                    size={16}
                    strokeWidth={1.5}
                    absoluteStrokeWidth
                    aria-hidden="true"
                    className={styles.styleTick}
                  />
                ) : null}
              </span>
              <span id={descId} className={styles.styleMeta}>
                {c.item
                  ? c.item.materials.slice(0, 2).map(slugWords).join(', ')
                  : (load.auto?.description ?? '')}
              </span>
            </button>
          );
        })}
        {load.state === 'loading'
          ? Array.from({ length: SKELETONS }, (_, k) => (
              <span
                key={`sk${k}`}
                className={styles.styleSkeleton}
                aria-hidden="true"
                data-skeleton=""
              >
                <span className={styles.styleSkeletonDots} />
                <span className={styles.styleSkeletonLine} />
              </span>
            ))
          : null}
      </div>
      {load.state === 'loading' ? (
        <p className="visually-hidden" role="status">
          {t('ws.style.loading')}
        </p>
      ) : null}
      {load.state === 'failed' ? (
        <div className={styles.row} data-styles-failed="">
          <p className={styles.help} role="status">
            {t('ws.style.failed')}
          </p>
          <button type="button" className={styles.iconButton} onClick={onRetry}>
            {t('ws.style.retry')}
          </button>
        </div>
      ) : null}
      {cards.length > STYLE_FIRST + 1 && chosenAt <= STYLE_FIRST ? (
        <button
          type="button"
          className={styles.linkButton}
          aria-expanded={showAll}
          onClick={() => setAll((v) => !v)}
        >
          {showAll ? t('ws.style.show_less') : t('ws.style.show_all')}
        </button>
      ) : null}
      {autoChosen ? (
        <p id={`${ids}-auto`} className={styles.help} data-auto-line="">
          {readingDone ? t('ws.style.auto_reading') : t('ws.style.auto_no_reading')}
        </p>
      ) : null}
    </>
  );
}
