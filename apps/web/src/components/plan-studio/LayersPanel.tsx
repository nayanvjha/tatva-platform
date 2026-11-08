'use client';

import type { PlanLayerSystemKey, PlanScene } from '@tatva/contracts';
import { LAYER_ORDER, layerState, levelUnderlay, type PlanCommand } from '@tatva/design';
import { Eye, EyeOff, Lock, LockOpen } from 'lucide-react';
import { useState } from 'react';
import styles from './studio.module.css';

/** What each layer holds now, and what an empty row says. */
function contents(plan: PlanScene, key: PlanLayerSystemKey): { count: number; empty: string } {
  switch (key) {
    case 'walls':
      return { count: plan.walls.length, empty: 'No walls yet' };
    case 'openings':
      return { count: plan.openings.length, empty: 'No doors or windows yet' };
    case 'rooms':
      return { count: plan.rooms.length, empty: 'No rooms yet' };
    case 'furniture':
      return { count: plan.furniture.length, empty: 'No furniture yet' };
    case 'stairs':
      return { count: plan.stairs.length, empty: 'No stairs yet' };
    case 'annotations':
      return { count: plan.annotations.length, empty: 'No notes yet' };
    case 'dimensions':
      return { count: plan.dimensions.length, empty: 'No dimensions yet' };
    case 'underlay':
      return { count: levelUnderlay(plan) ? 1 : 0, empty: 'No plan image' };
  }
}

/**
 * The layers panel (DS-029): each system layer can be shown or hidden and locked or unlocked.
 * Each change is stored in the plan through `set_layer` and is one undo step (D-DS-084). Hidden
 * layers are not drawn or picked; locked ones are drawn but nothing on them can change. Checks
 * still run on every layer.
 */
export function LayersPanel({
  plan,
  run,
}: {
  plan: PlanScene;
  run: (c: PlanCommand | PlanCommand[]) => void;
}) {
  const [note, setNote] = useState<string | null>(null);
  return (
    <div className={styles.panel}>
      <h2 className={styles.h2}>Layers</h2>
      <p className={styles.caption}>
        Hide a layer to see past it; lock it so nothing on it can be picked or changed. Saved with
        the plan; Undo takes a change back. Checks still look at every layer.
      </p>
      <ul className={styles.layerList}>
        {LAYER_ORDER.map((key) => {
          const st = layerState(plan, key);
          const { count, empty } = contents(plan, key);
          // An empty layer explains itself, unless it was already hidden or locked.
          const canShow = count > 0 || !st.visible;
          const canLock = count > 0 || st.locked;
          return (
            <li key={key} className={styles.layerRow} data-layer={key}>
              <span className={styles.layerName}>
                <strong>{st.name}</strong>
                <span className={styles.caption}>{count ? `${count}` : empty}</span>
              </span>
              <button
                type="button"
                className={`${styles.btn} ${styles.layerToggle} ${canShow ? '' : styles.unavailable}`}
                aria-pressed={st.visible}
                aria-disabled={!canShow}
                onClick={() => {
                  if (!canShow) {
                    setNote(`${empty}: nothing to hide yet.`);
                    return;
                  }
                  setNote(null);
                  run({ type: 'set_layer', layer: key, visible: !st.visible });
                }}
              >
                {st.visible ? (
                  <Eye size={16} aria-hidden="true" />
                ) : (
                  <EyeOff size={16} aria-hidden="true" />
                )}
                <span className={styles.srOnly}>{`${st.name}: `}</span>
                {st.visible ? 'Shown' : 'Hidden'}
              </button>
              <button
                type="button"
                className={`${styles.btn} ${styles.layerToggle} ${canLock ? '' : styles.unavailable}`}
                aria-pressed={st.locked}
                aria-disabled={!canLock}
                onClick={() => {
                  if (!canLock) {
                    setNote(`${empty}: nothing to lock yet.`);
                    return;
                  }
                  setNote(null);
                  run({ type: 'set_layer', layer: key, locked: !st.locked });
                }}
              >
                {st.locked ? (
                  <Lock size={16} aria-hidden="true" />
                ) : (
                  <LockOpen size={16} aria-hidden="true" />
                )}
                <span className={styles.srOnly}>{`${st.name}: `}</span>
                {st.locked ? 'Locked' : 'Unlocked'}
              </button>
            </li>
          );
        })}
      </ul>
      {note ? (
        <p className={styles.caption} role="status">
          {note}
        </p>
      ) : null}
      <p className={styles.caption}>
        Furniture arrives with the furniture tools; stairs with the floors work.
      </p>
    </div>
  );
}
