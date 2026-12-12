'use client';

import {
  QUOTATION_UNIT_LABEL,
  type BoqUnitPreference,
  type FinishSchedule,
  type FinishScheduleSurface,
  type PlanMaterialBoq,
} from '@tatva/contracts';
import type { FurnitureFinishRow } from '@tatva/design';
import { Fragment, useState } from 'react';
import styles from './studio.module.css';

/**
 * Scenario 2 W2.08: the BOQ by material and the finish schedule, worked out in the browser from
 * the plan on screen with the same per-surface areas as the room-wise BOQ. Quantities only: no
 * price, rate, amount or currency. Tables scroll inside the panel on narrow screens.
 */

const num = (n: number) =>
  n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const CATEGORY: Record<PlanMaterialBoq['lines'][number]['category'], string> = {
  flooring: 'Flooring',
  skirting: 'Skirting',
  wall_finish: 'Wall finish',
  ceiling: 'Ceiling',
};

/** By material: one row per finish and category; each expands to the rooms it comes from. */
export function MaterialBoqTable({ boq }: { boq: PlanMaterialBoq }) {
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const toggle = (id: string) =>
    setOpen((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  if (boq.lines.length === 0)
    return <p className={styles.muted}>No closed rooms to measure yet.</p>;
  return (
    <div className={styles.tableScroll}>
      <table className={styles.table}>
        <caption className={styles.srOnly}>Bill of quantities by material</caption>
        <thead>
          <tr>
            <th scope="col">Item</th>
            <th scope="col">Finish</th>
            <th scope="col">Quantity</th>
            <th scope="col">Unit</th>
          </tr>
        </thead>
        <tbody>
          {boq.lines.map((l) => (
            <Fragment key={l.id}>
              <tr>
                <th scope="row">
                  <button
                    type="button"
                    className={styles.linkBtn}
                    aria-expanded={open.has(l.id)}
                    onClick={() => toggle(l.id)}
                  >
                    {CATEGORY[l.category]}
                  </button>
                </th>
                <td>{l.finish_label}</td>
                <td>{num(l.quantity)}</td>
                <td>{QUOTATION_UNIT_LABEL[l.unit]}</td>
              </tr>
              {open.has(l.id)
                ? l.rooms.map((r) => (
                    <tr key={`${l.id}:${r.room_id}`} className={styles.subRow}>
                      <td colSpan={2}>
                        {r.level_name ? `${r.level_name}, ${r.room_name}` : r.room_name}
                      </td>
                      <td>{num(r.quantity)}</td>
                      <td>{QUOTATION_UNIT_LABEL[l.unit]}</td>
                    </tr>
                  ))
                : null}
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function surfaceName(s: FinishScheduleSurface, dadoMm: number | null): string {
  if (s.surface === 'floor') return 'Floor';
  if (s.surface === 'ceiling') return 'Ceiling';
  if (s.band === 'dado')
    return `Wall ${s.wall_id ?? ''}, dado to ${(dadoMm ?? 0).toLocaleString('en-IN')} mm`;
  if (s.band === 'above_dado') return `Wall ${s.wall_id ?? ''}, above the dado`;
  return `Wall ${s.wall_id ?? ''}`;
}

/** The finish schedule: room, surface, finish, area and skirting; a row selects the surface. */
export function FinishScheduleTable({
  schedule,
  units,
  onSelect,
}: {
  schedule: FinishSchedule;
  units: BoqUnitPreference;
  onSelect?: (item: { kind: 'room' | 'wall'; id: string }) => void;
}) {
  const area = units === 'imperial' ? 'sq ft' : 'sq m';
  const length = units === 'imperial' ? 'running ft' : 'running m';
  const measured = schedule.rooms.filter((r) => r.status === 'measured');
  const unmeasured = schedule.rooms.filter((r) => r.status !== 'measured');
  return (
    <>
      {measured.length === 0 ? (
        <p className={styles.muted}>Draw or generate a plan first.</p>
      ) : null}
      {measured.length ? (
        // A scroll box a keyboard can reach (axe scrollable-region-focusable).
        <div className={styles.tableScroll} tabIndex={0} role="region" aria-label="Finish schedule">
          <table className={styles.table}>
            <caption className={styles.srOnly}>Finish schedule</caption>
            <thead>
              <tr>
                <th scope="col">Room</th>
                <th scope="col">Surface</th>
                <th scope="col">Finish</th>
                <th scope="col">{`Area (${area})`}</th>
                <th scope="col">{`Skirting (${length})`}</th>
              </tr>
            </thead>
            <tbody>
              {measured.flatMap((r) =>
                r.surfaces.map((s) => (
                  <tr key={s.surface_ref}>
                    <td>{r.room_name}</td>
                    <th scope="row">
                      {onSelect ? (
                        <button
                          type="button"
                          className={styles.linkBtn}
                          onClick={() =>
                            onSelect(
                              s.wall_id
                                ? { kind: 'wall', id: s.wall_id }
                                : { kind: 'room', id: r.room_id },
                            )
                          }
                        >
                          {surfaceName(s, r.dado?.height_mm ?? null)}
                        </button>
                      ) : (
                        surfaceName(s, r.dado?.height_mm ?? null)
                      )}
                    </th>
                    <td>{s.finish_label}</td>
                    <td>{num(s.area)}</td>
                    <td>{s.skirting === null ? '' : num(s.skirting)}</td>
                  </tr>
                )),
              )}
            </tbody>
          </table>
        </div>
      ) : null}
      {unmeasured.length ? (
        <section aria-label="Could not measure">
          <h4 className={styles.boqRoomName}>Could not measure</h4>
          <ul className={styles.list}>
            {unmeasured.map((r) => (
              <li
                key={r.room_id}
                className={styles.muted}
              >{`${r.room_name}: ${r.reason ?? ''}`}</li>
            ))}
          </ul>
        </section>
      ) : null}
    </>
  );
}

/**
 * AHS-P05.7 (doc 22 section 5): the furniture section of the finish schedule, one row per part of
 * each modelled piece with its finish (`furnitureFinishRows`). Nothing when no piece has parts.
 */
export function FurnitureFinishTable({
  rows,
  caption = 'Furniture finishes',
}: {
  rows: readonly FurnitureFinishRow[];
  caption?: string;
}) {
  if (rows.length === 0) return null;
  return (
    <div
      className={styles.tableScroll}
      data-testid="furniture-finish-table"
      tabIndex={0}
      role="region"
      aria-label={caption}
    >
      <table className={styles.table}>
        <caption className={styles.srOnly}>{caption}</caption>
        <thead>
          <tr>
            <th scope="col">Piece</th>
            <th scope="col">Part</th>
            <th scope="col">Finish</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.ref} data-ref={r.ref}>
              <td>{r.level_name ? `${r.level_name}, ${r.piece_label}` : r.piece_label}</td>
              <th scope="row">{r.part_label}</th>
              <td>{r.finish_label}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
