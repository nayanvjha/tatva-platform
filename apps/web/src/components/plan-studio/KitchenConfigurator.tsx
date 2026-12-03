'use client';

import type {
  CabinetCarcass,
  CabinetModuleKind,
  PlanCabinetRun,
  PlanFinding,
  PlanScene,
} from '@tatva/contracts';
import {
  CARCASS_LABEL,
  CABINET_FIGURES,
  MODULE_LIBRARY,
  cabinetHardware,
  cabinetSchedule,
  checkCabinets,
  cutListCsv,
  fillRun,
  findingStatus,
  hardwareCsv,
  kitchenLayoutCandidates,
  runKinds,
  runParts,
  runsFromCandidate,
  scheduleCsv,
  sourceLine,
  type FindingCardData,
  type KitchenLayoutKind,
  type PlanAnalysis,
  type PlanCommand,
} from '@tatva/design';
import { useMemo, useState } from 'react';
import { FindingCard } from './FindingCard';
import { len, type Units } from './format';
import styles from './studio.module.css';

/**
 * Scenario 2 W3.03: the modular kitchen configurator under the kitchen layout cards. A professional
 * picks a layout, taps "Design cabinets" (each counter becomes a floor run and a wall run, filled
 * with library modules and fillers), then swaps module types and widths from the library, sets the
 * materials and downloads the schedule, cut list and hardware list. Every change is one plan
 * command (`set_cabinet_runs`), saved with the plan like any edit. Checks run on every change from
 * the same pure package the server uses. A viewer (or a homeowner reading) sees the lists only.
 * Shown only when `features.plan_modules` is on for the web (PLAN_MODULES).
 */
export const CABINET_COPY = {
  title: 'Cabinets',
  empty: 'Pick a kitchen layout above, then design its cabinets.',
  design: 'Design cabinets',
  redesign: 'Design cabinets again from this layout',
  fill: 'Fill with modules',
  remove: 'Remove all cabinets',
  floorRun: 'Floor run',
  wallRun: 'Wall run',
  checked: 'checked',
  draft: 'has findings to fix',
  module: 'Module type',
  width: 'Width',
  materials: 'Materials for every run in this kitchen',
  carcass: 'Carcass board',
  board: 'Board thickness',
  finish: 'Shutter finish (laminate or paint code)',
  hardware: 'Hardware',
  schedule: 'Download the cabinet schedule (CSV)',
  cutList: 'Download the cut list (CSV)',
  hardwareCsv: 'Download the hardware list (CSV)',
  cutPreview: 'Cut list',
  review: 'Needs professional review',
  library:
    'Module widths come from the Tatva module library; sizes marked as Tatva assumptions need a professional to confirm them.',
  noMachineCode: 'Records only: no machine code or nesting.',
} as const;

const runPrefix = (roomId: string) => `kc-${roomId.slice(0, 20)}`;

export function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

const NEXT_STEP: Record<string, string> = {
  'CAB-01': 'Attach the run to a wall again, or remove it.',
  'CAB-02': 'Use a longer wall, or leave this wall without cabinets.',
  'CAB-03': 'Tap "Fill with modules", or change a width so the run adds up.',
  'CAB-04': 'Pick a width from the library list.',
  'CAB-07': 'Leave that part open, or move the run off the window.',
  'CAB-08': 'Shorten the run so it stops before the door.',
  'CAB-09': 'Keep the door swing clear: shorten the run or move the door.',
  'CAB-10': 'Move the furniture piece or shorten the run.',
  'CAB-12': 'Make one run shallower or move it to widen the aisle.',
  'CAB-13': 'Remove one of the two runs.',
  'CAB-14': 'Ask a professional to confirm the shelf, or use a narrower unit.',
  'CAB-16': 'Select the generic kitchen base unit piece and delete it.',
  'CAB-17': 'Choose sliding shutters, or move the furniture away from the front.',
  'CAB-18': 'Make the section taller or deeper, or use shelves there.',
  'CAB-19': 'Make the loft lower, or leave it out.',
};

export function card(f: PlanFinding, i: number): FindingCardData {
  return {
    key: `${f.rule_id}-${i}`,
    status: findingStatus(f),
    note: f.severity === 'info',
    title: f.message,
    where: null,
    why: f.rule_id === 'CAB-14' ? CABINET_COPY.review : 'Checked against the plan as drawn.',
    rule_line: f.source ?? 'Measured from the drawing',
    verified: f.source ? false : null,
    next_step: NEXT_STEP[f.rule_id] ?? 'Change the run and the check runs again.',
    element_ids: f.element_ids,
    level_id: f.level_id ?? null,
    finding: f,
  };
}

/** The allowed widths of a kind (a filler and an open space take any width in their range). */
function widthChoices(kind: CabinetModuleKind): number[] {
  if (kind === 'filler') {
    const out: number[] = [];
    for (
      let w = CABINET_FIGURES.filler_min_mm.value;
      w <= CABINET_FIGURES.filler_max_mm.value;
      w += 5
    )
      out.push(w);
    return out;
  }
  return [...MODULE_LIBRARY[kind].widths_mm].sort((a, b) => a - b);
}

export function KitchenConfigurator({
  plan,
  analysis,
  roomId,
  pick,
  units,
  run,
  readOnly = false,
}: {
  plan: PlanScene;
  analysis: PlanAnalysis;
  roomId: string;
  pick: KitchenLayoutKind | null;
  units: Units;
  run: (c: PlanCommand | PlanCommand[]) => void;
  readOnly?: boolean;
}) {
  const prefix = runPrefix(roomId);
  const all = useMemo(() => plan.cabinet_runs ?? [], [plan.cabinet_runs]);
  const mine = all.filter((r) => r.id.startsWith(`${prefix}-`));
  const others = all.filter((r) => !r.id.startsWith(`${prefix}-`));
  const check = useMemo(() => checkCabinets(plan), [plan]);
  const [selected, setSelected] = useState<{ run: string; module: string } | null>(null);
  const [message, setMessage] = useState('');
  const levelId = plan.rooms.find((r) => r.id === roomId)?.level_id ?? plan.levels[0]!.id;

  const set = (runs: PlanCabinetRun[]) => {
    try {
      run({ type: 'set_cabinet_runs', runs: [...others, ...runs] });
      setMessage('');
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'The cabinets were not changed.');
    }
  };

  const design = () => {
    const cand = kitchenLayoutCandidates(plan, analysis, roomId).candidates.find(
      (c) => c.kind === pick && c.fits,
    );
    if (!cand) return;
    const keep = mine[0];
    const made = runsFromCandidate(
      cand,
      analysis,
      levelId,
      prefix,
      keep
        ? {
            carcass: keep.carcass,
            board_mm: keep.board_mm,
            shutter_finish: keep.shutter_finish,
            hardware: keep.hardware,
          }
        : undefined,
    );
    if (made.runs.length === 0) {
      setMessage(made.findings[0]?.message ?? 'This layout has no wall to hang cabinets on.');
      return;
    }
    set(made.runs);
    setMessage(made.findings.map((f) => f.message).join(' '));
  };

  const changeRun = (id: string, next: (r: PlanCabinetRun) => PlanCabinetRun) =>
    set(mine.map((r) => (r.id === id ? next(r) : r)));

  const findings = check.findings.filter((f) =>
    f.element_ids.some((e) => e.startsWith(`${prefix}-`)),
  );
  const runsView = check.runs.filter((v) => v.run.id.startsWith(`${prefix}-`));
  const parts = mine.flatMap(runParts);
  const first = mine[0];

  return (
    <section aria-label={CABINET_COPY.title} data-testid="kitchen-configurator">
      <h3 className={styles.h3}>{CABINET_COPY.title}</h3>
      {!readOnly && pick ? (
        <button type="button" className={styles.btn} onClick={design}>
          {mine.length ? CABINET_COPY.redesign : CABINET_COPY.design}
        </button>
      ) : null}
      {mine.length === 0 ? <p className={styles.muted}>{CABINET_COPY.empty}</p> : null}
      {message ? (
        <p className={styles.caption} role="status">
          {message}
        </p>
      ) : null}
      {runsView.map((v) => {
        const r = v.run;
        let t = 0;
        return (
          <div key={r.id}>
            <h4 className={styles.h3}>
              {`${r.tier === 'wall' ? CABINET_COPY.wallRun : CABINET_COPY.floorRun}, ${len(r.length_mm, units)} (${v.state === 'checked' ? CABINET_COPY.checked : CABINET_COPY.draft})`}
            </h4>
            {!readOnly ? (
              <button
                type="button"
                className={styles.btn}
                onClick={() => changeRun(r.id, (x) => fillRun(x).run)}
              >
                {CABINET_COPY.fill}
              </button>
            ) : null}
            <ol
              className={styles.list}
              aria-label={`Modules of this ${r.tier === 'wall' ? 'wall' : 'floor'} run`}
            >
              {r.modules.map((m) => {
                const at = t;
                t += m.width_mm;
                const on = selected?.run === r.id && selected.module === m.id;
                const text = `${MODULE_LIBRARY[m.kind].label}, ${m.width_mm} mm wide, from ${len(at, units)}`;
                return (
                  <li key={m.id}>
                    {readOnly ? (
                      text
                    ) : (
                      <button
                        type="button"
                        className={styles.linkBtn}
                        aria-pressed={on}
                        onClick={() => setSelected(on ? null : { run: r.id, module: m.id })}
                      >
                        {text}
                      </button>
                    )}
                    {on && !readOnly ? (
                      <span className={styles.row}>
                        <label>
                          {CABINET_COPY.module}{' '}
                          <select
                            value={m.kind}
                            onChange={(e) => {
                              const kind = e.target.value as CabinetModuleKind;
                              const choices = widthChoices(kind);
                              const width =
                                kind === 'open' || choices.includes(m.width_mm)
                                  ? m.width_mm
                                  : choices.reduce((b, w) =>
                                      Math.abs(w - m.width_mm) < Math.abs(b - m.width_mm) ? w : b,
                                    );
                              changeRun(r.id, (x) => ({
                                ...x,
                                modules: x.modules.map((y) =>
                                  y.id === m.id ? { ...y, kind, width_mm: width } : y,
                                ),
                              }));
                            }}
                          >
                            {runKinds(r).map((k) => (
                              <option key={k} value={k}>
                                {MODULE_LIBRARY[k].label}
                              </option>
                            ))}
                          </select>
                        </label>
                        {m.kind === 'open' ? null : (
                          <label>
                            {CABINET_COPY.width}{' '}
                            <select
                              value={m.width_mm}
                              onChange={(e) =>
                                changeRun(r.id, (x) => ({
                                  ...x,
                                  modules: x.modules.map((y) =>
                                    y.id === m.id ? { ...y, width_mm: Number(e.target.value) } : y,
                                  ),
                                }))
                              }
                            >
                              {[...new Set([m.width_mm, ...widthChoices(m.kind)])]
                                .sort((a, b) => a - b)
                                .map((w) => (
                                  <option key={w} value={w}>
                                    {`${w} mm`}
                                  </option>
                                ))}
                            </select>
                          </label>
                        )}
                      </span>
                    ) : null}
                  </li>
                );
              })}
            </ol>
          </div>
        );
      })}
      {first && !readOnly ? (
        <fieldset className={styles.field}>
          <legend>{CABINET_COPY.materials}</legend>
          <label>
            {CABINET_COPY.carcass}{' '}
            <select
              value={first.carcass}
              onChange={(e) =>
                set(mine.map((r) => ({ ...r, carcass: e.target.value as CabinetCarcass })))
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
            {CABINET_COPY.board}{' '}
            <select
              value={first.board_mm}
              onChange={(e) => set(mine.map((r) => ({ ...r, board_mm: Number(e.target.value) })))}
            >
              {[16, 18, 19].map((b) => (
                <option key={b} value={b}>{`${b} mm`}</option>
              ))}
            </select>
          </label>
          <label>
            {CABINET_COPY.finish}{' '}
            <input
              type="text"
              maxLength={80}
              defaultValue={first.shutter_finish ?? ''}
              onBlur={(e) => {
                const v = e.target.value.trim();
                const next = v.length ? v : null;
                if (next !== first.shutter_finish)
                  set(mine.map((r) => ({ ...r, shutter_finish: next })));
              }}
            />
          </label>
          <label>
            {CABINET_COPY.hardware}{' '}
            <select
              value={first.hardware}
              onChange={(e) =>
                set(
                  mine.map((r) => ({
                    ...r,
                    hardware: e.target.value as PlanCabinetRun['hardware'],
                  })),
                )
              }
            >
              <option value="soft_close">Soft-close</option>
              <option value="standard">Standard</option>
            </select>
          </label>
        </fieldset>
      ) : null}
      {findings.length ? (
        <ul className={styles.list} aria-label="Cabinet findings">
          {findings.map((f, i) => (
            <li key={`${f.rule_id}-${i}`}>
              <FindingCard card={card(f, i)} names={{}} />
            </li>
          ))}
        </ul>
      ) : null}
      {mine.length ? (
        <>
          <p className={styles.row}>
            <button
              type="button"
              className={styles.btn}
              onClick={() => download('cabinet-schedule.csv', scheduleCsv(cabinetSchedule(mine)))}
            >
              {CABINET_COPY.schedule}
            </button>
            <button
              type="button"
              className={styles.btn}
              onClick={() => download('cut-list.csv', cutListCsv(parts))}
            >
              {CABINET_COPY.cutList}
            </button>
            <button
              type="button"
              className={styles.btn}
              onClick={() => download('hardware.csv', hardwareCsv(cabinetHardware(mine)))}
            >
              {CABINET_COPY.hardwareCsv}
            </button>
          </p>
          <div className={styles.tableScroll}>
            <table className={styles.table} aria-label={CABINET_COPY.cutPreview}>
              <caption>{`${CABINET_COPY.cutPreview}: ${parts.length} part lines`}</caption>
              <thead>
                <tr>
                  <th scope="col">Part</th>
                  <th scope="col">Material</th>
                  <th scope="col">Length</th>
                  <th scope="col">Width</th>
                  <th scope="col">Qty</th>
                </tr>
              </thead>
              <tbody>
                {parts.slice(0, 12).map((p, i) => (
                  <tr key={`${p.module_id}-${p.name}-${i}`}>
                    <td>{p.name}</td>
                    <td>{p.material}</td>
                    <td className={styles.num}>{`${p.length_mm} mm`}</td>
                    <td className={styles.num}>{`${p.width_mm} mm`}</td>
                    <td className={styles.num}>{p.quantity}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {parts.length > 12 ? (
            <p className={styles.caption}>{`And ${parts.length - 12} more lines in the CSV.`}</p>
          ) : null}
          <p
            className={styles.caption}
          >{`${CABINET_COPY.library} ${CABINET_COPY.noMachineCode}`}</p>
          <p className={styles.caption}>{sourceLine(MODULE_LIBRARY.base.basis)}</p>
          {!readOnly ? (
            <button type="button" className={styles.btnGhost} onClick={() => set([])}>
              {CABINET_COPY.remove}
            </button>
          ) : null}
        </>
      ) : null}
    </section>
  );
}
