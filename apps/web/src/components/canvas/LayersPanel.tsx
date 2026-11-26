'use client';

import type { scene } from '@tatva/core';
import { Icon } from '@tatva/icons/web';
import type { IconName } from '@tatva/icons';
import { useState } from 'react';
import { alignOps, boxEdit, distributeOps, type BoxField } from './geometry';
import { layerRows, moveLayer } from './layers';
import styles from './canvas.module.css';

/**
 * G-13 gap close: the right-hand panel when nothing else is open. The inspector (one element: x, y,
 * width, height, rotation; one op on blur or Enter), the align and distribute buttons (two or more),
 * then the Layers list top to bottom: select on click, hide or show (kept on this device), move up
 * and move down. Every change is one op batch through `apply`, so it saves and undoes as usual.
 */
const ALIGN: { how: scene.Align; label: string; icon: IconName }[] = [
  { how: 'left', label: 'Align left', icon: 'align-start-vertical' },
  { how: 'centre', label: 'Align centre', icon: 'align-centre-vertical' },
  { how: 'right', label: 'Align right', icon: 'align-end-vertical' },
  { how: 'top', label: 'Align top', icon: 'align-start-horizontal' },
  { how: 'middle', label: 'Align middle', icon: 'align-centre-horizontal' },
  { how: 'bottom', label: 'Align bottom', icon: 'align-end-horizontal' },
];

const FIELDS: { field: BoxField; label: string }[] = [
  { field: 'x', label: 'X' },
  { field: 'y', label: 'Y' },
  { field: 'w', label: 'Width' },
  { field: 'h', label: 'Height' },
  { field: 'rotation', label: 'Rotation (degrees)' },
];

export function LayersPanel({
  sc,
  selected,
  hidden,
  canEdit,
  onSelect,
  onToggleHidden,
  apply,
}: {
  sc: scene.Scene;
  selected: string[];
  hidden: ReadonlySet<string>;
  canEdit: boolean;
  onSelect: (id: string) => void;
  onToggleHidden: (id: string) => void;
  apply: (ops: scene.SceneOp[]) => void;
}) {
  const rows = layerRows(sc, hidden);
  const sel = selected.filter((s) => sc.has(s));
  const one = sel.length === 1 ? sc.get(sel[0]!) : undefined;
  return (
    <aside className={styles.outline} aria-label="Layers">
      {one ? <Inspector el={one} canEdit={canEdit} apply={apply} /> : null}
      {canEdit && sel.length >= 2 ? (
        <div className={styles.alignBar} role="toolbar" aria-label="Align" data-testid="align-bar">
          {ALIGN.map((a) => (
            <button
              key={a.how}
              type="button"
              className={styles.iconButton}
              title={a.label}
              aria-label={a.label}
              onClick={() => apply(alignOps(sc, sel, a.how))}
            >
              <Icon name={a.icon} size={16} />
            </button>
          ))}
          <button
            type="button"
            className={styles.textButton}
            disabled={sel.length < 3}
            onClick={() => apply(distributeOps(sc, sel, 'x'))}
          >
            Distribute across
          </button>
          <button
            type="button"
            className={styles.textButton}
            disabled={sel.length < 3}
            onClick={() => apply(distributeOps(sc, sel, 'y'))}
          >
            Distribute down
          </button>
        </div>
      ) : null}
      <h2 className={styles.panelTitle}>Layers</h2>
      {rows.length === 0 ? (
        <p className={styles.muted}>
          Nothing here yet. Pick a tool and click the canvas, or drop a picture.
        </p>
      ) : null}
      <ul className={styles.outlineList} data-testid="layers-list">
        {rows.map((r) => (
          <li
            key={r.id}
            className={styles.layerRow}
            data-hidden={r.hidden ? 'true' : undefined}
            style={{ paddingLeft: `${r.depth * 12}px` }}
          >
            <button
              type="button"
              className={styles.outlineItem}
              aria-pressed={selected.includes(r.id)}
              disabled={r.hidden}
              onClick={() => onSelect(r.id)}
            >
              {r.label}
              {r.locked ? ' · locked' : ''}
              {r.ai ? ' · Made with AI' : ''}
              {r.hidden ? ' · hidden' : ''}
            </button>
            <button
              type="button"
              className={styles.iconButton}
              aria-pressed={hidden.has(r.id)}
              title={hidden.has(r.id) ? `Show ${r.label}` : `Hide ${r.label}`}
              aria-label={hidden.has(r.id) ? `Show ${r.label}` : `Hide ${r.label}`}
              onClick={() => onToggleHidden(r.id)}
            >
              <Icon name={hidden.has(r.id) ? 'show' : 'hide'} size={16} />
            </button>
            {canEdit ? (
              <>
                <button
                  type="button"
                  className={styles.iconButton}
                  title={`Move ${r.label} up`}
                  aria-label={`Move ${r.label} up`}
                  disabled={!r.canUp}
                  onClick={() => apply(moveLayer(sc, r.id, 'up'))}
                >
                  <Icon name="chevron-up" size={16} />
                </button>
                <button
                  type="button"
                  className={styles.iconButton}
                  title={`Move ${r.label} down`}
                  aria-label={`Move ${r.label} down`}
                  disabled={!r.canDown}
                  onClick={() => apply(moveLayer(sc, r.id, 'down'))}
                >
                  <Icon name="chevron-down" size={16} />
                </button>
              </>
            ) : null}
          </li>
        ))}
      </ul>
      <p className={styles.muted}>Hidden layers stay hidden on this device only.</p>
    </aside>
  );
}

function Inspector({
  el,
  canEdit,
  apply,
}: {
  el: scene.SceneElement;
  canEdit: boolean;
  apply: (ops: scene.SceneOp[]) => void;
}) {
  const fromEl = () => ({
    x: String(el.x),
    y: String(el.y),
    w: String(el.w),
    h: String(el.h),
    rotation: String(el.rotation),
  });
  const [draft, setDraft] = useState<Record<BoxField, string>>(fromEl);
  // The element moved or changed elsewhere (drag, undo, another person): the fields follow it.
  const sig = `${el.id}:${el.x}:${el.y}:${el.w}:${el.h}:${el.rotation}`;
  const [seen, setSeen] = useState(sig);
  if (seen !== sig) {
    setSeen(sig);
    setDraft(fromEl());
  }
  const readOnly = !canEdit || el.locked;
  const commit = (field: BoxField) => {
    const op = boxEdit(el, field, draft[field]);
    if (op) apply([op]);
    else setDraft((d) => ({ ...d, [field]: String(el[field]) }));
  };
  return (
    <div className={styles.inspector} role="group" aria-label="Position and size">
      {FIELDS.map((f) => (
        <label key={f.field}>
          {f.label}
          <input
            type="number"
            inputMode="numeric"
            step={1}
            value={draft[f.field]}
            readOnly={readOnly}
            aria-readonly={readOnly}
            data-field={f.field}
            onChange={(e) => setDraft((d) => ({ ...d, [f.field]: e.target.value }))}
            onBlur={() => commit(f.field)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                commit(f.field);
              }
              if (e.key === 'Escape') setDraft(fromEl());
            }}
          />
        </label>
      ))}
      {el.locked ? <p className={styles.muted}>Locked. Unlock to change it.</p> : null}
    </div>
  );
}
