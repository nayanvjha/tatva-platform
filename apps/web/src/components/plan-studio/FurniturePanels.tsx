'use client';

import type { PlanFinding, PlanScene } from '@tatva/contracts';
import {
  analysePlan,
  FURNITURE_RESIZE_MAX_MM,
  FURNITURE_RESIZE_MIN_MM,
  FURNITURE_SNAP_MM,
  furnitureBadge,
  furnitureKind,
  genericFurniture,
  genericSizeLine,
  nextQuarterTurn,
  type PlanCommand,
  roomAt,
} from '@tatva/design';
import { useId, useState } from 'react';
import { len, parseTypedLength, type Units } from './format';
import { FURNITURE_COPY as C, furnitureName, furnitureSize } from './furniture-copy';
import { useFurnitureOn } from './furniture-flag';
import { FurniturePicker } from './FurniturePicker';
import { PieceChecks } from './PartChecks';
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
 * from, rotation and lock, and the actions Move, Turn, Resize (MVP-T20) and Remove. Replace and
 * Change material wait for BF-091 and BF-092. A piece is also dragged on the canvas (MVP-T20).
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
  const [resizing, setResizing] = useState(false);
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
              {item && f.size.source === 'generic_standard'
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
          className={styles.btn}
          aria-expanded={resizing}
          disabled={f.locked}
          onClick={() => setResizing((v) => !v)}
        >
          {C.resize}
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
      {resizing && !f.locked ? (
        <ResizeForm
          key={`${f.id}:${f.size.width_mm}:${f.size.depth_mm}`}
          widthMm={f.size.width_mm}
          depthMm={f.size.depth_mm}
          fixed={f.size.source === 'catalogue_listed' || f.size.source === 'site_verified'}
          units={units}
          onApply={(width_mm, depth_mm) =>
            run({ type: 'resize_furniture', id: f.id, width_mm, depth_mm })
          }
        />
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
      {/* AHS-P03.3: a modelled piece's part checks, read only, behind `part_model`. */}
      <PieceChecks plan={plan} id={f.id} />
    </div>
  );
}

/**
 * MVP-T20: width and depth for the selected piece, typed in the person's units and sent as one
 * `resize_furniture` (one undo step). The fields start at the piece's size. Out-of-range or
 * unreadable values say why and send nothing; a catalogue product or a measured piece keeps its
 * size and shows why instead of the fields.
 */
export function ResizeForm({
  widthMm,
  depthMm,
  fixed,
  units,
  onApply,
}: {
  widthMm: number;
  depthMm: number;
  fixed: boolean;
  units: Units;
  onApply: (width_mm: number, depth_mm: number) => void;
}) {
  const id = useId();
  const [width, setWidth] = useState(len(widthMm, units));
  const [depth, setDepth] = useState(len(depthMm, units));
  const [problem, setProblem] = useState<string | null>(null);
  if (fixed) return <p className={styles.caption}>{C.sizeFixed}</p>;
  const range = C.sizeRange(
    len(FURNITURE_RESIZE_MIN_MM, units),
    len(FURNITURE_RESIZE_MAX_MM, units),
  );
  const apply = () => {
    const w = parseTypedLength(width, units);
    const d = parseTypedLength(depth, units);
    const ok = (n: number | null): n is number =>
      n !== null && n >= FURNITURE_RESIZE_MIN_MM && n <= FURNITURE_RESIZE_MAX_MM;
    if (!ok(w) || !ok(d)) {
      setProblem(range);
      return;
    }
    setProblem(null);
    onApply(Math.round(w), Math.round(d));
  };
  return (
    <form
      className={styles.furnActions}
      role="group"
      aria-label={C.resize}
      onSubmit={(e) => {
        e.preventDefault();
        apply();
      }}
    >
      <label className={styles.typedField}>
        <span>{C.width}</span>
        <input
          className={`${styles.input} ${problem ? styles.inputError : ''}`}
          value={width}
          inputMode="decimal"
          aria-describedby={`${id}-msg`}
          aria-invalid={problem ? true : undefined}
          onChange={(e) => setWidth(e.target.value)}
        />
      </label>
      <label className={styles.typedField}>
        <span>{C.depth}</span>
        <input
          className={`${styles.input} ${problem ? styles.inputError : ''}`}
          value={depth}
          inputMode="decimal"
          aria-describedby={`${id}-msg`}
          aria-invalid={problem ? true : undefined}
          onChange={(e) => setDepth(e.target.value)}
        />
      </label>
      <button type="submit" className={styles.btn}>
        {C.applySize}
      </button>
      <p id={`${id}-msg`} className={styles.caption} role={problem ? 'alert' : undefined}>
        {problem ?? range}
      </p>
    </form>
  );
}
