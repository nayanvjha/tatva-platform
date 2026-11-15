'use client';

import type { PlanScene } from '@tatva/contracts';
import {
  type GenericFurnitureItem,
  genericFurnitureFor,
  genericSizeLine,
  type PlanCommand,
  placeFurniture,
} from '@tatva/design';
import { useId, useState } from 'react';
import type { Units } from './format';
import { FURNITURE_COPY as C, furnitureSize } from './furniture-copy';
import { useFurnitureOn } from './furniture-flag';
import styles from './studio.module.css';

type PickerState =
  { kind: 'idle' } | { kind: 'error'; message: string } | { kind: 'added'; message: string };

/**
 * BF-090 furniture picker (prompt sections 8 and 9). The generic pieces for the chosen room: the
 * ones offered first for its type, then "Other pieces". No search box. Choosing a piece asks the
 * engine where it fits (against the longest free wall, clear of other pieces and door swings);
 * when it does not fit, the plan is unchanged and the failure line says why, in the person's
 * units. Otherwise the piece is added as one undo step. Every piece says "Generic, not a real
 * product" and either where its size comes from or "Tatva standard size, estimate". Renders
 * nothing while `PLAN_STUDIO_FURNITURE` is off. The open state is the caller's (local state).
 */
export function FurniturePicker({
  plan,
  roomId,
  units,
  run,
  onClose,
  placement = 'beside',
}: {
  plan: PlanScene;
  roomId: string;
  units: Units;
  run: (c: PlanCommand | PlanCommand[]) => void;
  onClose: () => void;
  /** `beside`: next to the selected-room card (laptop); `sheet`: inside the phone's bottom sheet. */
  placement?: 'beside' | 'sheet';
}) {
  const on = useFurnitureOn();
  const titleId = useId();
  const [state, setState] = useState<PickerState>({ kind: 'idle' });
  const room = plan.rooms.find((r) => r.id === roomId);
  if (!on || !room) return null;
  const { first, other } = genericFurnitureFor(room.type);

  const choose = (item: GenericFurnitureItem) => {
    const at = placeFurniture(plan, item, room.id);
    if (!at.ok) {
      setState({
        kind: 'error',
        message:
          at.reason === 'no_space'
            ? C.noSpace(room.name, item.label, furnitureSize(item.width_mm, item.depth_mm, units))
            : at.message,
      });
      return;
    }
    run({
      type: 'add_furniture',
      key: item.key,
      room_id: room.id,
      at: { x_mm: at.x_mm, y_mm: at.y_mm, rotation_deg: at.rotation_deg },
    });
    setState({ kind: 'added', message: C.added(item.label) });
  };

  const group = (label: string, items: GenericFurnitureItem[]) =>
    items.length ? (
      <section className={styles.furnGroup} aria-label={label}>
        <h4 className={styles.furnGroupTitle}>{label}</h4>
        <ul className={styles.furnList}>
          {items.map((item) => (
            <li key={item.key}>
              <button
                type="button"
                className={styles.furnItem}
                data-testid={`furniture-item-${item.key}`}
                onClick={() => choose(item)}
              >
                <span className={styles.furnLabel}>{item.label}</span>
                <span className={styles.furnSize}>
                  {furnitureSize(item.width_mm, item.depth_mm, units)}
                </span>
                <span className={styles.furnBasis}>{genericSizeLine(item)}</span>
                <span className={styles.furnBadge}>{C.badge}</span>
              </button>
            </li>
          ))}
        </ul>
      </section>
    ) : null;

  return (
    <div
      className={`${styles.furnPicker} ${placement === 'sheet' ? styles.furnPickerSheet : ''}`}
      role="dialog"
      aria-labelledby={titleId}
      data-testid="furniture-picker"
    >
      <div className={styles.furnHead}>
        <h3 id={titleId} className={styles.furnTitle}>
          {C.title(room.name)}
        </h3>
        <button type="button" className={styles.btnGhost} onClick={onClose}>
          {C.close}
        </button>
      </div>
      <p className={styles.furnNote}>{C.note}</p>
      <p className={styles.furnStatus} role="status" aria-live="polite">
        {state.kind === 'added' ? state.message : ''}
      </p>
      {state.kind === 'error' ? (
        <p className={styles.furnError} role="alert">
          {state.message}
        </p>
      ) : null}
      <div className={styles.furnScroll}>
        {group(C.forRoom, first)}
        {group(C.other, other)}
      </div>
    </div>
  );
}
