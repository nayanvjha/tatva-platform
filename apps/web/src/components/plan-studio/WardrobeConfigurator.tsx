'use client';

import type { CabinetCarcass, PlanCabinetRun, PlanScene, WardrobeInside } from '@tatva/contracts';
import {
  CARCASS_LABEL,
  MODULE_LIBRARY,
  cabinetHardware,
  checkCabinets,
  cutListCsv,
  hardwareCsv,
  roomWallIds,
  runParts,
  splitSections,
  wardrobeInner,
  type PlanAnalysis,
  type PlanCommand,
} from '@tatva/design';
import { useMemo, useState } from 'react';
import { FindingCard } from './FindingCard';
import { len, type Units } from './format';
import { CABINET_COPY, card, download } from './KitchenConfigurator';
import styles from './studio.module.css';

/**
 * Scenario 2 W3.04: wardrobes on a room wall, on the W3.03 module engine (one engine). A
 * professional adds a wardrobe run on one of the room's walls, chooses hinged or sliding shutters,
 * splits it into sections, picks each section's inside and loft, and sets the materials. Inside
 * sizes are read as text after board thickness; WRD-01, WRD-02 and WRD-03 front clearances show as
 * findings with their source. Every change is one `set_cabinet_runs` command saved with the plan.
 * A viewer reads the sections and findings only. Behind the web's PLAN_MODULES variable.
 */
export const WARDROBE_COPY = {
  title: 'Wardrobe',
  wall: 'Wall',
  add: 'Add wardrobe',
  split: 'Split into sections',
  shutter: 'Shutters',
  hinged: 'Hinged',
  sliding: 'Sliding',
  inside: 'Inside',
  loft: 'Loft above',
  noLoft: 'No loft',
  remove: 'Remove the wardrobe',
  cutList: 'Download the wardrobe cut list (CSV)',
  hardwareCsv: 'Download the wardrobe hardware (CSV)',
  front: 'Front view of the sections',
} as const;

const INSIDE_LABEL: Record<WardrobeInside, string> = {
  long_hanging: 'Long hanging',
  double_hanging: 'Double hanging',
  shelves: 'Shelves',
  drawers: 'Drawers and shelves',
};

const prefixOf = (roomId: string) => `wr-${roomId.slice(0, 20)}`;

export function WardrobeConfigurator({
  plan,
  analysis,
  roomId,
  units,
  run,
  readOnly = false,
}: {
  plan: PlanScene;
  analysis: PlanAnalysis;
  roomId: string;
  units: Units;
  run: (c: PlanCommand | PlanCommand[]) => void;
  readOnly?: boolean;
}) {
  const prefix = prefixOf(roomId);
  const all = useMemo(() => plan.cabinet_runs ?? [], [plan.cabinet_runs]);
  const mine = all.filter((r) => r.id.startsWith(`${prefix}-`));
  const others = all.filter((r) => !r.id.startsWith(`${prefix}-`));
  const check = useMemo(() => checkCabinets(plan), [plan]);
  const walls = roomWallIds(analysis, roomId)
    .map((id) => analysis.walls.get(id))
    .filter((w) => w !== undefined);
  const [wallId, setWallId] = useState('');
  const [message, setMessage] = useState('');
  const room = analysis.rooms.find((g) => g.room.id === roomId);

  const set = (runs: PlanCabinetRun[]) => {
    try {
      run({ type: 'set_cabinet_runs', runs: [...others, ...runs] });
      setMessage('');
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'The wardrobe was not changed.');
    }
  };

  const add = () => {
    const w = walls.find((x) => x.wall.id === (wallId || walls[0]?.wall.id));
    const poly = room?.inner_polygon ?? [];
    if (!w || poly.length < 3) return;
    const c = {
      x: poly.reduce((s, p) => s + p.x, 0) / poly.length,
      y: poly.reduce((s, p) => s + p.y, 0) / poly.length,
    };
    const cross = (w.b.x - w.a.x) * (c.y - w.a.y) - (w.b.y - w.a.y) * (c.x - w.a.x);
    // Clear of the corners: half a wall thickness and 50 mm at each end (a Tatva assumption).
    const margin = Math.round(w.wall.thickness_mm / 2 + 50);
    const length = Math.min(2_400, Math.round(w.length_mm) - 2 * margin);
    if (length < 450) {
      setMessage('This wall is too short for a wardrobe.');
      return;
    }
    const start = Math.round((w.length_mm - length) / 2);
    const fresh: PlanCabinetRun = {
      id: `${prefix}-${mine.length + 1}`,
      level_id: room!.room.level_id,
      wall_id: w.wall.id,
      side: cross > 0 ? 'left' : 'right',
      tier: 'base',
      start_mm: start,
      length_mm: length,
      modules: [],
      carcass: 'bwp_ply',
      board_mm: 18,
      shutter_finish: null,
      hardware: 'soft_close',
      family: 'wardrobe',
      shutter: 'hinged',
    };
    set([...mine, splitSections(fresh).run]);
  };

  const change = (id: string, next: (r: PlanCabinetRun) => PlanCabinetRun) =>
    set(mine.map((r) => (r.id === id ? next(r) : r)));

  const findings = check.findings.filter((f) =>
    f.element_ids.some((e) => e.startsWith(`${prefix}-`)),
  );
  const parts = mine.flatMap(runParts);

  return (
    <section aria-label={WARDROBE_COPY.title} data-testid="wardrobe-configurator">
      <h3 className={styles.h3}>{WARDROBE_COPY.title}</h3>
      {!readOnly && walls.length ? (
        <p className={styles.row}>
          <label>
            {WARDROBE_COPY.wall}{' '}
            <select value={wallId} onChange={(e) => setWallId(e.target.value)}>
              {walls.map((w, i) => (
                <option key={w.wall.id} value={w.wall.id}>
                  {`Wall ${i + 1}, ${len(w.length_mm, units)}`}
                </option>
              ))}
            </select>
          </label>
          <button type="button" className={styles.btn} onClick={add}>
            {WARDROBE_COPY.add}
          </button>
        </p>
      ) : null}
      {message ? (
        <p className={styles.caption} role="status">
          {message}
        </p>
      ) : null}
      {mine.map((r) => {
        const v = check.runs.find((x) => x.run.id === r.id);
        const sections = r.modules.filter((m) => m.kind === 'wardrobe');
        const total = r.modules.reduce((s, m) => s + m.width_mm, 0) || 1;
        let x = 0;
        return (
          <div key={r.id}>
            <h4 className={styles.h3}>
              {`${len(r.length_mm, units)}, ${r.shutter === 'sliding' ? 'sliding' : 'hinged'} (${v?.state === 'checked' ? CABINET_COPY.checked : CABINET_COPY.draft})`}
            </h4>
            <svg
              role="img"
              aria-label={WARDROBE_COPY.front}
              viewBox={`0 0 ${total} 1000`}
              width="100%"
              height="80"
              preserveAspectRatio="none"
            >
              {r.modules.map((m) => {
                const at = x;
                x += m.width_mm;
                const loft = m.loft_mm ? 200 : 0;
                return (
                  <g key={m.id}>
                    <rect
                      x={at}
                      y={loft}
                      width={m.width_mm}
                      height={1000 - loft}
                      fill="none"
                      stroke="currentColor"
                      strokeWidth={8}
                    />
                    {loft ? (
                      <rect
                        x={at}
                        y={0}
                        width={m.width_mm}
                        height={loft}
                        fill="none"
                        stroke="currentColor"
                        strokeWidth={8}
                      />
                    ) : null}
                    {m.inside === 'long_hanging' || m.inside === 'double_hanging' ? (
                      <line
                        x1={at + 40}
                        x2={at + m.width_mm - 40}
                        y1={loft + 220}
                        y2={loft + 220}
                        stroke="currentColor"
                        strokeWidth={8}
                      />
                    ) : null}
                    {m.inside === 'double_hanging' ? (
                      <line
                        x1={at + 40}
                        x2={at + m.width_mm - 40}
                        y1={loft + 600}
                        y2={loft + 600}
                        stroke="currentColor"
                        strokeWidth={8}
                      />
                    ) : null}
                  </g>
                );
              })}
            </svg>
            {!readOnly ? (
              <p className={styles.row}>
                <label>
                  {WARDROBE_COPY.shutter}{' '}
                  <select
                    value={r.shutter ?? 'hinged'}
                    onChange={(e) =>
                      change(r.id, (y) => ({
                        ...y,
                        shutter: e.target.value as 'hinged' | 'sliding',
                      }))
                    }
                  >
                    <option value="hinged">{WARDROBE_COPY.hinged}</option>
                    <option value="sliding">{WARDROBE_COPY.sliding}</option>
                  </select>
                </label>
                <button
                  type="button"
                  className={styles.btn}
                  onClick={() => change(r.id, (y) => splitSections(y).run)}
                >
                  {WARDROBE_COPY.split}
                </button>
              </p>
            ) : null}
            <ol className={styles.list} aria-label="Wardrobe sections">
              {sections.map((m) => (
                <li key={m.id}>
                  <span>{`${MODULE_LIBRARY.wardrobe.label}, ${m.width_mm} mm wide: ${wardrobeInner(r, m).text}${m.loft_mm ? `, loft ${m.loft_mm} mm` : ''}`}</span>
                  {!readOnly ? (
                    <span className={styles.row}>
                      <label>
                        {WARDROBE_COPY.inside}{' '}
                        <select
                          value={m.inside ?? 'shelves'}
                          onChange={(e) =>
                            change(r.id, (y) => ({
                              ...y,
                              modules: y.modules.map((z) =>
                                z.id === m.id
                                  ? { ...z, inside: e.target.value as WardrobeInside }
                                  : z,
                              ),
                            }))
                          }
                        >
                          {(Object.keys(INSIDE_LABEL) as WardrobeInside[]).map((k) => (
                            <option key={k} value={k}>
                              {INSIDE_LABEL[k]}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label>
                        {WARDROBE_COPY.loft}{' '}
                        <select
                          value={m.loft_mm ?? 0}
                          onChange={(e) =>
                            change(r.id, (y) => ({
                              ...y,
                              modules: y.modules.map((z) => {
                                if (z.id !== m.id) return z;
                                const { loft_mm: _old, ...rest } = z;
                                const v2 = Number(e.target.value);
                                return v2 > 0 ? { ...rest, loft_mm: v2 } : rest;
                              }),
                            }))
                          }
                        >
                          <option value={0}>{WARDROBE_COPY.noLoft}</option>
                          {[450, 600].map((h) => (
                            <option key={h} value={h}>{`${h} mm`}</option>
                          ))}
                        </select>
                      </label>
                    </span>
                  ) : null}
                </li>
              ))}
            </ol>
            {!readOnly ? (
              <p className={styles.row}>
                <label>
                  {CABINET_COPY.carcass}{' '}
                  <select
                    value={r.carcass}
                    onChange={(e) =>
                      change(r.id, (y) => ({ ...y, carcass: e.target.value as CabinetCarcass }))
                    }
                  >
                    {(Object.keys(CARCASS_LABEL) as CabinetCarcass[]).map((c) => (
                      <option key={c} value={c}>
                        {CARCASS_LABEL[c]}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  {CABINET_COPY.finish}{' '}
                  <input
                    type="text"
                    maxLength={80}
                    defaultValue={r.shutter_finish ?? ''}
                    onBlur={(e) => {
                      const val = e.target.value.trim() || null;
                      if (val !== r.shutter_finish)
                        change(r.id, (y) => ({ ...y, shutter_finish: val }));
                    }}
                  />
                </label>
                <button
                  type="button"
                  className={styles.btnGhost}
                  onClick={() => set(mine.filter((y) => y.id !== r.id))}
                >
                  {WARDROBE_COPY.remove}
                </button>
              </p>
            ) : null}
          </div>
        );
      })}
      {findings.length ? (
        <ul className={styles.list} aria-label="Wardrobe findings">
          {findings.map((f, i) => (
            <li key={`${f.rule_id}-${i}`}>
              <FindingCard card={card(f, i)} names={{}} />
            </li>
          ))}
        </ul>
      ) : null}
      {mine.length ? (
        <p className={styles.row}>
          <button
            type="button"
            className={styles.btn}
            onClick={() => download('wardrobe-cut-list.csv', cutListCsv(parts))}
          >
            {WARDROBE_COPY.cutList}
          </button>
          <button
            type="button"
            className={styles.btn}
            onClick={() => download('wardrobe-hardware.csv', hardwareCsv(cabinetHardware(mine)))}
          >
            {WARDROBE_COPY.hardwareCsv}
          </button>
        </p>
      ) : null}
    </section>
  );
}
