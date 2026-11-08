'use client';

import type { PlanFinding, PlanScene, PlanStairKind } from '@tatva/contracts';
import {
  DRAWN_STAIR_KINDS,
  type PlanCommand,
  ringArea,
  STAIR_KIND_LABEL,
  stairGeometry,
  suggestRiserCount,
} from '@tatva/design';
import { useState } from 'react';
import { area, len, type Units } from './format';
import { LengthField } from './Inspector';
import styles from './studio.module.css';

/**
 * DS-015 sub-task 15: the inspector for a picked stair or floor opening. A stair shows its kind,
 * width, going, riser count with the computed riser height, landing depth and turn, with its live
 * findings (each naming its source or labelled an assumption).
 */
export function LevelPartInspector({
  doc,
  part,
  findings,
  units,
  run,
  onClose,
}: {
  doc: PlanScene;
  part: { kind: 'stair' | 'void'; id: string };
  findings: PlanFinding[];
  units: Units;
  run: (c: PlanCommand | PlanCommand[]) => void;
  onClose: () => void;
}) {
  const mine = findings.filter((f) => f.element_ids.includes(part.id));
  if (part.kind === 'void') {
    const v = doc.voids.find((x) => x.id === part.id);
    if (!v) return null;
    const a = Math.abs(ringArea(v.outline.map((p) => ({ x: p.x_mm, y: p.y_mm }))));
    return (
      <div className={styles.panel}>
        <h2 className={styles.h2}>Floor opening</h2>
        <p className={styles.muted}>{`${area(a, units)}, ${v.kind.replace('_', ' ')}`}</p>
        <p className={styles.caption}>
          Its area is left out of the floor and carpet area of the room it is in.
        </p>
        <Findings list={mine} />
        <div className={styles.row}>
          <button
            type="button"
            className={styles.btn}
            onClick={() => {
              run({ type: 'remove_void', id: v.id });
              onClose();
            }}
          >
            Delete opening
          </button>
        </div>
      </div>
    );
  }
  const s = doc.stairs.find((x) => x.id === part.id);
  if (!s) return null;
  const g = stairGeometry(s, doc.levels);
  const from = doc.levels.find((l) => l.id === s.from_level_id)?.name ?? 'its floor';
  const to = doc.levels.find((l) => l.id === s.to_level_id)?.name ?? 'the floor above';
  const update = (patch: Extract<PlanCommand, { type: 'update_stair' }>['patch']) =>
    run({ type: 'update_stair', id: s.id, patch });
  const turning = s.kind !== 'straight';
  return (
    <div className={styles.panel}>
      <h2 className={styles.h2}>Stair</h2>
      <p className={styles.muted}>{`From the ${from} up to the ${to}`}</p>
      <label className={styles.field}>
        <span>Kind</span>
        <select
          className={styles.select}
          value={s.kind}
          onChange={(e) => update({ kind: e.target.value as PlanStairKind })}
        >
          {DRAWN_STAIR_KINDS.map((k) => (
            <option key={k} value={k}>
              {STAIR_KIND_LABEL[k]}
            </option>
          ))}
        </select>
      </label>
      <LengthField label="Width" mm={s.width.value_mm} onCommit={(v) => update({ width_mm: v })} />
      <LengthField
        label="Going (tread)"
        mm={s.tread_mm}
        onCommit={(v) => update({ going_mm: v })}
      />
      <RiserField
        risers={s.risers}
        rise={g.rise_mm}
        onCommit={(n) => update({ risers: n })}
        units={units}
      />
      <p className={styles.caption} aria-live="polite">
        {g.riser_height_mm === null
          ? 'Riser height unknown: a floor is missing.'
          : `Each riser is ${len(Math.round(g.riser_height_mm), units)} over a floor-to-floor rise of ${len(g.rise_mm ?? 0, units)}.`}
      </p>
      {turning ? (
        <>
          <LengthField
            label="Landing depth"
            mm={g.landing_mm ?? s.width.value_mm}
            onCommit={(v) => update({ landing_mm: v })}
          />
          <label className={styles.field}>
            <span>Turn at the landing</span>
            <select
              className={styles.select}
              value={s.turn ?? 'right'}
              onChange={(e) => update({ turn: e.target.value as 'left' | 'right' })}
            >
              <option value="right">Right</option>
              <option value="left">Left</option>
            </select>
          </label>
        </>
      ) : null}
      <div className={styles.row}>
        <button
          type="button"
          className={styles.btn}
          onClick={() =>
            run({
              type: 'rotate_stair',
              id: s.id,
              rotation_deg: ((s.rotation_deg + 90) % 360) as 0 | 90 | 180 | 270,
            })
          }
        >
          Turn a quarter
        </button>
        <button
          type="button"
          className={styles.btn}
          onClick={() => {
            run({ type: 'remove_stair', id: s.id });
            onClose();
          }}
        >
          Delete stair
        </button>
      </div>
      <p className={styles.caption}>
        Its opening in the floor above moves with it. Stair checks are flagged for professional
        review, never certified.
      </p>
      <Findings list={mine} />
    </div>
  );
}

function RiserField({
  risers,
  rise,
  onCommit,
  units,
}: {
  risers: number;
  rise: number | null;
  onCommit: (n: number) => void;
  units: Units;
}) {
  const [text, setText] = useState(String(risers));
  const [prev, setPrev] = useState(risers);
  if (prev !== risers) {
    setPrev(risers);
    setText(String(risers));
  }
  const commit = () => {
    const n = Number(text);
    if (Number.isInteger(n) && n !== risers) onCommit(n);
  };
  void units;
  return (
    <label className={styles.field}>
      <span>
        Risers
        {rise ? ` (${suggestRiserCount(rise)} keeps each within 190 mm)` : ''}
      </span>
      <input
        className={styles.input}
        value={text}
        inputMode="numeric"
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && commit()}
      />
    </label>
  );
}

function Findings({ list }: { list: PlanFinding[] }) {
  if (!list.length) return <p className={styles.caption}>No findings on this.</p>;
  return (
    <ul className={styles.list}>
      {list.map((f, i) => (
        <li
          key={i}
          className={`${styles.finding} ${f.severity === 'error' ? styles.sevError : f.severity === 'warning' ? styles.sevWarning : styles.sevInfo}`}
        >
          <strong>{`${f.rule_id} · ${f.basis}`}</strong>
          <br />
          {f.message}
          {f.source ? (
            <>
              <br />
              <span className={styles.caption}>{`Source: ${f.source}`}</span>
            </>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
