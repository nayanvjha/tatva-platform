'use client';

import type { PlanScene } from '@tatva/contracts';
import { comparePlanPieces, comparePlans, focusLevel } from '@tatva/design';
import { useMemo, useState } from 'react';
import type { LinkedCamera } from '../View3D';
import { View3D } from '../View3DLazy';
import optionStyles from '../options/options.module.css';
import studio from '../studio.module.css';
import styles from './editor3d.module.css';

/**
 * AHS-P05.8 (doc 23 section 5.13): an earlier point of this session's history compared with the
 * plan now. The changed objects come from the engine (`comparePlans` for rooms and modelled parts,
 * `comparePlanPieces` for pieces), never worked out here; sizes are whole mm. The list shows
 * first, so a slow device never has to build two more scenes; "Show both in 3D" adds two views
 * that turn together (BF-102 `LinkedCamera`), and a view the browser refuses says so.
 */
export const COMPARE_COPY = {
  title: 'Compare with now',
  caption: (words: string) => `Before "${words}" compared with the plan now.`,
  none: 'Nothing a person would notice changed between these two points.',
  piece: 'What changed',
  room: 'Room',
  part: 'Piece and part',
  before: 'Before',
  after: 'Now',
  show3d: 'Show both in 3D',
  hide3d: 'Hide the 3D views',
  before3d: '3D view before this change',
  after3d: '3D view of the plan now',
  failed: 'This browser could not show another 3D view. The list above is complete.',
  none_value: 'None',
} as const;

const m2 = (mm2: number) => `${(mm2 / 1_000_000).toFixed(1)} m²`;
const box = (s: { width_mm: number; depth_mm: number; height_mm: number } | null) =>
  s ? `${s.width_mm} x ${s.depth_mm} x ${s.height_mm} mm` : COMPARE_COPY.none_value;
const partBox = (b: { min: readonly number[]; max: readonly number[] } | null) =>
  b
    ? `${b.max.map((v, i) => Math.round(v - (b.min[i] ?? 0))).join(' x ')} mm`
    : COMPARE_COPY.none_value;

export interface CompareRow {
  key: string;
  kind: 'room' | 'piece' | 'part';
  name: string;
  before: string;
  after: string;
}

/** The changed objects, rooms then pieces then parts, from the engine's comparisons. */
export function compareRows(before: PlanScene, after: PlanScene): CompareRow[] {
  const c = comparePlans(before, after);
  const rows: CompareRow[] = [];
  for (const r of c.rooms.added)
    rows.push({
      key: `ra-${r.id}`,
      kind: 'room',
      name: `${r.name} (added)`,
      before: COMPARE_COPY.none_value,
      after: m2(r.area_mm2),
    });
  for (const r of c.rooms.removed)
    rows.push({
      key: `rr-${r.id}`,
      kind: 'room',
      name: `${r.name} (removed)`,
      before: m2(r.area_mm2),
      after: COMPARE_COPY.none_value,
    });
  for (const r of c.rooms.resized)
    rows.push({
      key: `rs-${r.id}`,
      kind: 'room',
      name: `${r.name} (resized)`,
      before: m2(r.area_before_mm2),
      after: m2(r.area_after_mm2),
    });
  for (const p of comparePlanPieces(before, after))
    rows.push({
      key: `p-${p.object_id}`,
      kind: 'piece',
      name:
        p.change === 'changed'
          ? `${p.label} (${p.changes.map((x) => CHANGE_WORD[x]).join(', ')})`
          : `${p.label} (${p.change})`,
      before: box(p.size_before),
      after: box(p.size_after),
    });
  for (const p of c.parts ?? [])
    for (const r of p.rows)
      rows.push({
        key: `pt-${p.object_id}-${r.part_id}`,
        kind: 'part',
        name: `${p.label}: ${r.part_id.replace(/_/g, ' ')} (${r.change})`,
        before: partBox(r.bbox_before),
        after: partBox(r.bbox_after),
      });
  return rows;
}

const CHANGE_WORD = {
  size: 'resized',
  place: 'moved',
  turn: 'turned',
  elevation: 'raised or lowered',
  lock: 'lock',
  parts: 'parts',
} as const;

export function ComparePanel({
  before,
  after,
  levelId,
  words,
}: {
  before: PlanScene;
  after: PlanScene;
  /** The floor the 3D views show (the editor's active floor). */
  levelId: string;
  /** The change's words, for the caption. */
  words: string;
}) {
  const rows = useMemo(() => compareRows(before, after), [before, after]);
  const [show3d, setShow3d] = useState(false);
  const [linked, setLinked] = useState<LinkedCamera | null>(null);
  const [failed, setFailed] = useState(false);
  const plans = useMemo(
    () => (show3d ? [focusLevel(before, levelId), focusLevel(after, levelId)] : null),
    [show3d, before, after, levelId],
  );
  return (
    <div className={styles.compare} data-testid="editor3d-compare">
      <p className={studio.muted}>{COMPARE_COPY.caption(words)}</p>
      {rows.length ? (
        <table className={studio.boq} data-testid="editor3d-compare-list">
          <caption className={studio.srOnly}>{COMPARE_COPY.title}</caption>
          <thead>
            <tr>
              <th scope="col">{COMPARE_COPY.piece}</th>
              <th scope="col">{COMPARE_COPY.before}</th>
              <th scope="col">{COMPARE_COPY.after}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key} data-kind={r.kind}>
                <th scope="row">{r.name}</th>
                <td>{r.before}</td>
                <td>{r.after}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className={studio.muted}>{COMPARE_COPY.none}</p>
      )}
      <button
        type="button"
        className={studio.btn}
        aria-expanded={show3d}
        onClick={() => {
          setShow3d((s) => !s);
          setFailed(false);
        }}
      >
        {show3d ? COMPARE_COPY.hide3d : COMPARE_COPY.show3d}
      </button>
      {failed ? (
        <p className={studio.muted} role="status">
          {COMPARE_COPY.failed}
        </p>
      ) : null}
      {plans && !failed ? (
        <ul className={optionStyles.view3dPair} data-testid="editor3d-compare-3d">
          {plans.map((p, i) => (
            <li key={i} className={optionStyles.view3dItem}>
              <span className={studio.caption}>
                {i === 0 ? COMPARE_COPY.before : COMPARE_COPY.after}
              </span>
              <div className={optionStyles.view3dBox}>
                <View3D
                  plan={p}
                  mode="orbit"
                  camera={linked}
                  onCameraChange={setLinked}
                  ariaLabel={i === 0 ? COMPARE_COPY.before3d : COMPARE_COPY.after3d}
                  testName={i === 0 ? 'compare-before' : 'compare-after'}
                  loadingText={null}
                  onFail={() => setFailed(true)}
                />
              </div>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
