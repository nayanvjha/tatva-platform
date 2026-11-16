'use client';

import type { PlanFinding, PlanScene } from '@tatva/contracts';
import {
  analysePlan,
  FURNITURE_SNAP_MM,
  furnitureBadge,
  furnitureKind,
  genericFurniture,
  genericSizeLine,
  nextQuarterTurn,
  type PlanCommand,
  roomAt,
} from '@tatva/design';
import { useState } from 'react';
import type { Units } from './format';
import { FURNITURE_COPY as C, furnitureName, furnitureSize } from './furniture-copy';
import { useFurnitureOn } from './furniture-flag';
import { FurniturePicker } from './FurniturePicker';
import styles from './studio.module.css';

/**
 * BF-090: the "Add furniture" room action and its picker, beside the selected-room panel. Hidden
 * while `PLAN_STUDIO_FURNITURE` is off. The picker's open state is local.
 */
export function AddFurnitureEntry({
  plan,
  roomId,
  units,
  run,
  placement = 'beside',
}: {
  plan: PlanScene;
  roomId: string;
  units: Units;
  run: (c: PlanCommand | PlanCommand[]) => void;
  placement?: 'beside' | 'sheet';
}) {
  const on = useFurnitureOn();
  const [open, setOpen] = useState(false);
  if (!on) return null;
  return (
    <>
      <button
        type="button"
        className={styles.btn}
        aria-expanded={open}
        data-testid="add-furniture"
        onClick={() => setOpen((v) => !v)}
      >
        {C.action}
      </button>
      {open ? (
        <FurniturePicker
          plan={plan}
          roomId={roomId}
          units={units}
          run={run}
          placement={placement}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}

/**
 * BF-090: the selected piece (Advanced inspector): its label and badge, size, where the size comes
 * from, rotation and lock, and the actions Move, Turn and Remove. Resize, Replace and Change
 * material wait for BF-091 and BF-092.
 */
export function FurniturePanel({
  plan,
  id,
  units,
  findings,
  run,
  onDone,
}: {
  plan: PlanScene;
  id: string;
  units: Units;
  findings: PlanFinding[];
  run: (c: PlanCommand | PlanCommand[]) => void;
  onDone: () => void;
}) {
  const on = useFurnitureOn();
  const [moving, setMoving] = useState(false);
  const f = plan.furniture.find((x) => x.id === id);
  if (!on) return null;
  if (!f) return <p className={styles.muted}>That piece is gone.</p>;
  const room = roomAt(analysePlan(plan, f.level_id), { x: f.x_mm, y: f.y_mm });
  const item = f.item.kind === 'generic' ? genericFurniture(f.item.ref) : undefined;
  const mine = findings.filter((x) => x.element_ids.includes(f.id));
  const step = FURNITURE_SNAP_MM;
  const move = (dx: number, dy: number) =>
    run({ type: 'move_furniture', id: f.id, by: { dx_mm: dx, dy_mm: dy } });
  return (
    <div className={styles.panel} data-testid="furniture-panel">
      <h2 className={styles.h2}>{C.heading}</h2>
      <p
        className={styles.furnPanelLabel}
        aria-label={furnitureName(f, room?.room.name ?? null, units)}
      >
        {f.item.label}
      </p>
      {/* BF-092 (D-BF-0922): exactly one badge for every piece. */}
      <span className={styles.furnBadge} data-testid="furniture-badge">
        {furnitureBadge(f)}
      </span>
      <table className={styles.table}>
        <tbody>
          <tr>
            <th scope="row">{C.size}</th>
            <td className={styles.num}>{furnitureSize(f.size.width_mm, f.size.depth_mm, units)}</td>
          </tr>
          <tr>
            <th scope="row">{C.basis}</th>
            <td>
              {item
                ? genericSizeLine(item)
                : furnitureKind(f) === 'verified'
                  ? C.confirmed
                  : (f.size.note ?? C.estimate)}
            </td>
          </tr>
          <tr>
            <th scope="row">{C.rotation}</th>
            <td className={styles.num}>{`${f.rotation_deg} degrees`}</td>
          </tr>
        </tbody>
      </table>
      <label className={styles.row}>
        <input
          type="checkbox"
          checked={f.locked}
          onChange={(e) => run({ type: 'set_furniture_lock', id: f.id, locked: e.target.checked })}
        />
        <span>{C.lock}</span>
      </label>
      {f.locked ? <p className={styles.caption}>{C.locked}</p> : null}
      <div className={styles.furnActions}>
        <button
          type="button"
          className={styles.btn}
          aria-expanded={moving}
          disabled={f.locked}
          onClick={() => setMoving((v) => !v)}
        >
          {C.move}
        </button>
        <button
          type="button"
          className={styles.btn}
          disabled={f.locked}
          onClick={() =>
            run({
              type: 'rotate_furniture',
              id: f.id,
              rotation_deg: nextQuarterTurn(f.rotation_deg),
            })
          }
        >
          {C.turn}
        </button>
        <button
          type="button"
          className={styles.btnGhost}
          disabled={f.locked}
          onClick={() => {
            run({ type: 'remove_furniture', id: f.id });
            onDone();
          }}
        >
          {C.remove}
        </button>
      </div>
      {moving && !f.locked ? (
        <div className={styles.furnActions} role="group" aria-label={C.move}>
          <button type="button" className={styles.btn} onClick={() => move(-step, 0)}>
            {C.moveLeft}
          </button>
          <button type="button" className={styles.btn} onClick={() => move(step, 0)}>
            {C.moveRight}
          </button>
          <button type="button" className={styles.btn} onClick={() => move(0, -step)}>
            {C.moveUp}
          </button>
          <button type="button" className={styles.btn} onClick={() => move(0, step)}>
            {C.moveDown}
          </button>
        </div>
      ) : null}
      <h3 className={styles.h3}>Checks</h3>
      {mine.length ? (
        <ul className={styles.list}>
          {mine.map((x, i) => (
            <li key={i} className={`${styles.finding} ${styles.sevWarning}`}>
              {x.message}
            </li>
          ))}
        </ul>
      ) : (
        <p className={styles.caption}>No findings here.</p>
      )}
    </div>
  );
}
