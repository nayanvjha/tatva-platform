'use client';

import type { PanelFamily, PlanPanelDesign, PlanScene } from '@tatva/contracts';
import {
  PANEL_FAMILY_LABEL,
  analysePlan,
  levelWallHeight,
  panelDxf,
  panelProblems,
  panelsView,
  type PlanCommand,
} from '@tatva/design';
import { useMemo, useState } from 'react';
import { FindingCard } from './FindingCard';
import { card, download } from './KitchenConfigurator';
import styles from './studio.module.css';

/**
 * Scenario 2 W3.05: wall panels on the wall shown in the Elevations tab. The professional picks a
 * family and types the region and module sizes in mm (typed numbers, not only drag); openings are
 * cut out with the margin, never covered. A design past the wall end, above the floor height or
 * overlapping another is refused with the reason (the server refuses it the same way). Each change
 * is one `set_panel_designs` command saved with the plan. The schedule and the DXF profile (geometry
 * only, in mm) download here. Viewers read the designs. Behind the web's PLAN_PANELS variable.
 */
export const PANEL_COPY = {
  title: 'Wall panels',
  add: 'Add panels',
  remove: 'Remove',
  dxf: 'Download the DXF profile',
  schedule: 'Download the panel schedule (CSV)',
  empty: 'No panels on this wall yet.',
  preview: 'Panel layout on this wall, openings cut out',
} as const;

const FIELDS = [
  ['start_mm', 'From (along the wall, mm)'],
  ['length_mm', 'Length (mm)'],
  ['bottom_mm', 'From the floor (mm)'],
  ['height_mm', 'Height (mm)'],
  ['module_mm', 'Module width (mm)'],
  ['depth_mm', 'Depth (mm)'],
  ['spacing_mm', 'Joint spacing (mm)'],
  ['margin_mm', 'Margin round openings (mm)'],
] as const;
type Field = (typeof FIELDS)[number][0];

export function PanelTool({
  plan,
  roomId,
  wallId,
  run,
  readOnly = false,
}: {
  plan: PlanScene;
  roomId: string;
  wallId: string;
  run: (c: PlanCommand | PlanCommand[]) => void;
  readOnly?: boolean;
}) {
  const room = plan.rooms.find((r) => r.id === roomId);
  const levelId = room?.level_id ?? plan.levels[0]!.id;
  const an = useMemo(() => analysePlan(plan, levelId), [plan, levelId]);
  const wall = an.walls.get(wallId);
  const roomGeom = an.rooms.find((g) => g.room.id === roomId);
  const th = wall?.wall.thickness_mm ?? 0;
  const [family, setFamily] = useState<PanelFamily>('fluted');
  const [fixing, setFixing] = useState<PlanPanelDesign['fixing']>('batten');
  const [finish, setFinish] = useState('');
  const [message, setMessage] = useState('');
  const [nums, setNums] = useState<Partial<Record<Field, number>>>({});
  const all = plan.panel_designs ?? [];
  const view = useMemo(() => panelsView('', 1, plan), [plan]);
  if (!wall || !roomGeom) return null;

  const poly = roomGeom.inner_polygon;
  const c = {
    x: poly.reduce((s, p) => s + p.x, 0) / Math.max(1, poly.length),
    y: poly.reduce((s, p) => s + p.y, 0) / Math.max(1, poly.length),
  };
  const side: PlanPanelDesign['side'] =
    (wall.b.x - wall.a.x) * (c.y - wall.a.y) - (wall.b.y - wall.a.y) * (c.x - wall.a.x) > 0
      ? 'left'
      : 'right';
  const defaults: Record<Field, number> = {
    start_mm: Math.round(th),
    length_mm: Math.max(50, Math.round(wall.length_mm - 2 * th)),
    bottom_mm: 0,
    height_mm: levelWallHeight(plan, levelId).value_mm,
    module_mm: 300,
    depth_mm: 18,
    spacing_mm: 0,
    margin_mm: 25,
  };
  const value = (f: Field) => nums[f] ?? defaults[f];
  const mine = view.designs.filter((v) => v.design.wall_id === wallId && v.design.side === side);

  const set = (designs: PlanPanelDesign[]) => {
    const problems = panelProblems(plan, designs);
    if (problems.length) {
      setMessage(problems.join(' '));
      return;
    }
    run({ type: 'set_panel_designs', designs });
    setMessage('');
  };
  const add = () => {
    let n = all.length + 1;
    while (all.some((d) => d.id === `pn-${n}`)) n += 1;
    set([
      ...all,
      {
        id: `pn-${n}`,
        level_id: levelId,
        wall_id: wallId,
        side,
        family,
        start_mm: value('start_mm'),
        length_mm: value('length_mm'),
        bottom_mm: value('bottom_mm'),
        height_mm: value('height_mm'),
        module_mm: value('module_mm'),
        depth_mm: value('depth_mm'),
        spacing_mm: value('spacing_mm'),
        margin_mm: value('margin_mm'),
        fixing,
        finish: finish.trim() || null,
      },
    ]);
  };

  return (
    <section aria-label={PANEL_COPY.title} data-testid="panel-tool">
      <h3 className={styles.h3}>{PANEL_COPY.title}</h3>
      {mine.length === 0 ? <p className={styles.muted}>{PANEL_COPY.empty}</p> : null}
      {mine.map((v) => {
        const d = v.design;
        const W = d.length_mm;
        const H = d.bottom_mm + d.height_mm;
        return (
          <div key={d.id}>
            <p>
              {`${PANEL_FAMILY_LABEL[d.family]}: ${v.pieces.length} pieces, ${v.area_m2} m² (${v.cut_out_m2} m² cut out for openings)${d.finish ? `, ${d.finish}` : ''}`}
            </p>
            <svg
              role="img"
              aria-label={PANEL_COPY.preview}
              viewBox={`0 ${-H} ${W} ${H}`}
              width="100%"
              height="80"
              preserveAspectRatio="none"
            >
              {v.pieces.map((p, i) => (
                <rect
                  key={i}
                  x={p.x_mm}
                  y={-(p.z_mm + p.height_mm)}
                  width={p.width_mm}
                  height={p.height_mm}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={Math.max(4, W / 400)}
                />
              ))}
            </svg>
            <p className={styles.row}>
              <button
                type="button"
                className={styles.btn}
                onClick={() => download(`panel-${d.id}.dxf`, panelDxf(v))}
              >
                {PANEL_COPY.dxf}
              </button>
              <button
                type="button"
                className={styles.btn}
                onClick={() =>
                  download(
                    `panel-${d.id}-schedule.csv`,
                    [
                      'family,width_mm,height_mm,depth_mm,count,area_m2,finish,fixing',
                      ...view.schedule
                        .filter((r) => r.design_id === d.id)
                        .map((r) =>
                          [
                            r.family,
                            r.width_mm,
                            r.height_mm,
                            r.depth_mm,
                            r.count,
                            r.area_m2,
                            `"${(r.finish ?? '').replaceAll('"', '""')}"`,
                            `"${r.fixing}"`,
                          ].join(','),
                        ),
                    ].join('\r\n') + '\r\n',
                  )
                }
              >
                {PANEL_COPY.schedule}
              </button>
              {!readOnly ? (
                <button
                  type="button"
                  className={styles.btnGhost}
                  onClick={() => set(all.filter((x) => x.id !== d.id))}
                >
                  {PANEL_COPY.remove}
                </button>
              ) : null}
            </p>
            <ul className={styles.list} aria-label="Panel findings">
              {view.findings
                .filter((f) => f.element_ids.includes(d.id))
                .map((f, i) => (
                  <li key={`${f.rule_id}-${i}`}>
                    <FindingCard card={card(f, i)} names={{}} />
                  </li>
                ))}
            </ul>
          </div>
        );
      })}
      {!readOnly ? (
        <fieldset className={styles.field}>
          <legend>{PANEL_COPY.add}</legend>
          <label>
            Family{' '}
            <select value={family} onChange={(e) => setFamily(e.target.value as PanelFamily)}>
              {(Object.keys(PANEL_FAMILY_LABEL) as PanelFamily[]).map((f) => (
                <option key={f} value={f}>
                  {PANEL_FAMILY_LABEL[f]}
                </option>
              ))}
            </select>
          </label>
          {FIELDS.map(([f, label]) => (
            <label key={f}>
              {label}{' '}
              <input
                type="number"
                inputMode="numeric"
                value={value(f)}
                onChange={(e) => setNums({ ...nums, [f]: Math.round(Number(e.target.value)) })}
              />
            </label>
          ))}
          <label>
            Fixing{' '}
            <select
              value={fixing}
              onChange={(e) => setFixing(e.target.value as PlanPanelDesign['fixing'])}
            >
              <option value="batten">Battens</option>
              <option value="adhesive">Adhesive</option>
              <option value="clip">Concealed clips</option>
              <option value="screw">Screws</option>
            </select>
          </label>
          <label>
            Finish code{' '}
            <input
              type="text"
              maxLength={80}
              value={finish}
              onChange={(e) => setFinish(e.target.value)}
            />
          </label>
          <button type="button" className={styles.btn} onClick={add}>
            {PANEL_COPY.add}
          </button>
        </fieldset>
      ) : null}
      {message ? (
        <p className={styles.error} role="alert">
          {message}
        </p>
      ) : null}
    </section>
  );
}
