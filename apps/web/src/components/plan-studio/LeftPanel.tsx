'use client';

import type { PlanFinding, PlanScene, PlanStatusStep } from '@tatva/contracts';
import {
  type LadderStep,
  type PlanAnalysis,
  type PlanCommand,
  isLayerVisible,
  layerOfId,
  SYSTEM_LAYER_NAME,
  levelLabel,
  levelsByElevation,
  planQuantities,
  planQuantitiesWholeHome,
  selectionFromIds,
  selectOne,
  type SelectionSet,
  explainFinding,
  planElementNames,
  vastuNote,
  isWaterAndAirRule,
} from '@tatva/design';
import { Icon } from '@tatva/icons/web';
import { type KeyboardEvent, type ReactNode, useEffect, useId, useMemo, useState } from 'react';
import { AssistantPanel } from './AssistantPanel';
import { askFrom, usePlanInterpretersContext } from './model-path';
import { BoqView } from './BoqView';
import { STATE_LABEL, STEP_LABEL, type Units } from './format';
import { LayersPanel } from './LayersPanel';
import { ElevationsPanel } from './ElevationsPanel';
import { PlanOutline } from './PlanOutline';
import { SectionsPanel } from './SectionsPanel';
import { CeilingPanel } from './CeilingPanel';
import { addVersion, deleteVersion, listVersions, type StoredVersion } from './store';
import styles from './studio.module.css';
import { WhyButton, whyLabel } from './WhyPanel';

export type LeftTab =
  | 'assistant'
  | 'checks'
  | 'status'
  | 'quantities'
  | 'versions'
  | 'layers'
  | 'outline'
  | 'elevations'
  | 'sections'
  | 'ceiling';

const TABS: { id: LeftTab; label: string }[] = [
  { id: 'assistant', label: 'Assistant' },
  { id: 'checks', label: 'Checks' },
  { id: 'status', label: 'Status' },
  { id: 'quantities', label: 'Quantities' },
  { id: 'versions', label: 'Versions' },
  { id: 'layers', label: 'Layers' },
  // DS-030: the plan as text.
  { id: 'outline', label: 'Plan list' },
  // Scenario 2 W2.05: wall elevations from the plan.
  { id: 'elevations', label: 'Elevations' },
  // Scenario 2 W2.06: sections along saved section lines.
  { id: 'sections', label: 'Sections' },
  // Scenario 2 W2.07: the reflected ceiling plan, coves and drops (behind features.plan_ceilings).
  { id: 'ceiling', label: 'Ceiling' },
];

export function LeftPanel({
  tab,
  onTab,
  plan,
  analysis,
  findings,
  ladder,
  selection,
  units,
  planId,
  run,
  readOnly = false,
  panels = false,
  onSelect,
  onRestore,
  status,
  outlineHeadingId,
  doc,
  activeLevel,
  ceilings = false,
  onLevelFinding,
  assistant,
  vastu,
  vastuZones,
  checksExtra,
  statusExtra,
}: {
  tab: LeftTab;
  onTab: (t: LeftTab) => void;
  plan: PlanScene;
  analysis: PlanAnalysis;
  findings: PlanFinding[];
  ladder: LadderStep[];
  selection: SelectionSet;
  units: Units;
  planId: string;
  run: (c: PlanCommand | PlanCommand[]) => void;
  /** W2.06: a view-only member sees sections but cannot add or remove lines. */
  readOnly?: boolean;
  /** Scenario 2 W3.05 (PLAN_PANELS): the wall panel tool on the Elevations tab. */
  panels?: boolean;
  onSelect: (s: SelectionSet) => void;
  onRestore: (scene: PlanScene) => void;
  /** DS-030: for the plan list. */
  status: PlanStatusStep;
  outlineHeadingId: string;
  /** DS-015: the whole plan (all floors) and the floor on screen; a finding on another floor
   * switches to it. Absent: `plan` is the whole plan. */
  doc?: PlanScene;
  activeLevel?: string;
  /** Scenario 2 W2.07 (`features.plan_ceilings`): show the Ceiling tab. */
  ceilings?: boolean;
  onLevelFinding?: (levelId: string, elementIds: string[]) => void;
  /** DS-045: the assistant's link to the editor history (apply as one step, undo, canvas outline). */
  assistant?: {
    present: PlanScene;
    apply: (commands: PlanCommand[], summary: string) => PlanScene | null;
    undo: () => void;
    preview: (outlines: { x: number; y: number }[][] | null) => void;
  };
  /** BF-193: the Vastu section and Advanced Vastu settings, under the checks. */
  vastu?: ReactNode;
  /** BF-193: the rooms' Vastu zones for the plan list. */
  vastuZones?: readonly { id: string; text: string }[];
  /** BF-141 / DS-053: "Report" under the checks. */
  checksExtra?: ReactNode;
  /** BF-141 / DS-054, DS-055: review, site visit and approval under the status ladder. */
  statusExtra?: ReactNode;
}) {
  const whole = doc ?? plan;
  // BF-110: the editor passes the assistant's reader built from the chosen interpreter (the
  // fixed reader itself while every switch is off).
  const ask = askFrom(usePlanInterpretersContext().edit);
  const errors = findings.filter((f) => f.severity === 'error').length;
  const warnings = findings.filter((f) => f.severity === 'warning').length;
  // DS-030: the tabs pattern (WAI-ARIA): one tab stop, arrow keys, Home and End move between tabs.
  const base = useId();
  const tabId = (t: LeftTab) => `${base}-tab-${t}`;
  const panelId = `${base}-panel`;
  const tabs = ceilings ? TABS : TABS.filter((t) => t.id !== 'ceiling');
  const onTabKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    const i = tabs.findIndex((t) => t.id === tab);
    const next =
      e.key === 'ArrowRight' || e.key === 'ArrowDown'
        ? (i + 1) % tabs.length
        : e.key === 'ArrowLeft' || e.key === 'ArrowUp'
          ? (i - 1 + tabs.length) % tabs.length
          : e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? tabs.length - 1
              : -1;
    if (next < 0) return;
    e.preventDefault();
    const t = tabs[next]!.id;
    onTab(t);
    requestAnimationFrame(() => document.getElementById(tabId(t))?.focus());
  };
  return (
    <>
      <div className={styles.tabs} role="tablist" aria-label="Plan tools">
        {tabs.map((t) => (
          <button
            key={t.id}
            id={tabId(t.id)}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            aria-controls={panelId}
            tabIndex={tab === t.id ? 0 : -1}
            className={`${styles.tab} ${tab === t.id ? styles.tabActive : ''}`}
            onClick={() => onTab(t.id)}
            onKeyDown={onTabKey}
          >
            {t.label}
            {t.id === 'checks' && errors + warnings ? ` (${errors + warnings})` : ''}
          </button>
        ))}
      </div>
      <div id={panelId} role="tabpanel" aria-labelledby={tabId(tab)} className={styles.tabPanel}>
        {/* DS-045: kept mounted so the conversation and the change list survive a tab switch. */}
        <div hidden={tab !== 'assistant'}>
          {assistant ? (
            <AssistantPanel
              plan={plan}
              selection={selection}
              present={assistant.present}
              onApply={assistant.apply}
              onUndo={assistant.undo}
              onPreview={assistant.preview}
              units={units}
              ask={ask}
            />
          ) : null}
        </div>
        {tab === 'checks' ? (
          <Checks
            findings={findings}
            plan={plan}
            analysis={analysis}
            onSelect={onSelect}
            doc={whole}
            activeLevel={activeLevel}
            onLevelFinding={onLevelFinding}
          />
        ) : null}
        {tab === 'checks' && vastu ? <div className={styles.panel}>{vastu}</div> : null}
        {tab === 'checks' && checksExtra ? <div className={styles.panel}>{checksExtra}</div> : null}
        {tab === 'status' ? <Status ladder={ladder} /> : null}
        {tab === 'status' && statusExtra ? <div className={styles.panel}>{statusExtra}</div> : null}
        {tab === 'quantities' ? (
          <Quantities
            plan={plan}
            analysis={analysis}
            units={units}
            doc={whole}
            activeLevel={activeLevel}
            onSelect={onSelect}
          />
        ) : null}
        {tab === 'versions' ? (
          <Versions planId={planId} plan={whole} onRestore={onRestore} />
        ) : null}
        {tab === 'layers' ? <LayersPanel plan={plan} run={run} /> : null}
        {tab === 'elevations' ? (
          <ElevationsPanel plan={plan} panels={panels ? { run, readOnly } : null} />
        ) : null}
        {tab === 'sections' ? <SectionsPanel plan={plan} run={run} readOnly={readOnly} /> : null}
        {tab === 'ceiling' && ceilings ? (
          <CeilingPanel plan={plan} run={run} readOnly={readOnly} activeLevel={activeLevel} />
        ) : null}
        {tab === 'outline' ? (
          <PlanOutline
            plan={plan}
            analysis={analysis}
            findings={findings}
            status={status}
            headingId={outlineHeadingId}
            onSelect={onSelect}
            vastuZones={vastuZones}
          />
        ) : null}
      </div>
    </>
  );
}

/** DS-052: the basis badge on a water and air finding. */
const BASIS_BADGE: Record<PlanFinding['basis'], string> = {
  regulation: 'Regulation',
  guideline: 'Published guide',
  assumption: 'Tatva guide',
  geometric: 'From the plan',
  preference: 'Preference',
};

export function Checks({
  findings,
  plan,
  analysis,
  onSelect,
  doc,
  activeLevel,
  onLevelFinding,
}: {
  findings: PlanFinding[];
  plan: PlanScene;
  analysis: PlanAnalysis;
  onSelect: (s: SelectionSet) => void;
  doc: PlanScene;
  activeLevel?: string;
  onLevelFinding?: (levelId: string, elementIds: string[]) => void;
}) {
  // DS-015: on a plan with floors, findings are grouped by floor, with a floor filter.
  const levels = levelsByElevation(doc);
  const multi = levels.length > 1;
  const [filter, setFilter] = useState<string>('all');
  // A finding selects every element it names (DS-028); on another floor it switches there first.
  const select = (f: PlanFinding) => {
    if (
      multi &&
      f.level_id &&
      onLevelFinding &&
      (f.level_id !== activeLevel ||
        f.rule_id.startsWith('PL-STAIR') ||
        f.rule_id.startsWith('PL-VOID'))
    ) {
      onLevelFinding(f.level_id, f.element_ids);
      return;
    }
    const s = selectionFromIds(plan, f.element_ids);
    if (s.items.length) onSelect(s);
  };
  void analysis;
  // DS-029: checks run on every layer; a finding on a hidden layer says so.
  const hiddenOf = (f: PlanFinding) => {
    const keys = new Set(
      f.element_ids.flatMap((id) => {
        const k = layerOfId(plan, id);
        return k && !isLayerVisible(plan, k) ? [k] : [];
      }),
    );
    return [...keys].map((k) => SYSTEM_LAYER_NAME[k]).join(', ');
  };
  const order = { error: 0, warning: 1, info: 2 } as const;
  const shown =
    multi && filter !== 'all' ? findings.filter((f) => f.level_id === filter) : findings;
  const all = [...shown].sort((a, b) => order[a.severity] - order[b.severity]);
  // DS-051: preferences (Vastu) sit under their own heading, never mixed with errors.
  // DS-052: water and air (wet areas, kitchen, ventilation) sit in their own group.
  const waterAir = all.filter((f) => f.basis !== 'preference' && isWaterAndAirRule(f.rule_id));
  const sorted = all.filter((f) => f.basis !== 'preference' && !isWaterAndAirRule(f.rule_id));
  const preferences = all.filter((f) => f.basis === 'preference');
  const vastuHint = vastuNote(plan);
  // DS-046: element names for "Why?" (rooms and floors of the whole plan).
  const names = planElementNames(doc);
  const groups = multi
    ? [
        ...levels.map((l) => ({
          key: l.id,
          title: levelLabel(l),
          list: sorted.filter((f) => f.level_id === l.id),
        })),
        { key: 'plan', title: 'Whole plan', list: sorted.filter((f) => !f.level_id) },
      ].filter((g) => g.list.length)
    : [{ key: 'all', title: '', list: sorted }];
  return (
    <div className={styles.panel}>
      <h2 className={styles.h2}>Checks</h2>
      {multi ? (
        <label className={styles.field}>
          <span>Floor</span>
          <select
            className={styles.select}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          >
            <option value="all">All floors</option>
            {levels.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <p className={styles.caption}>
        Run on every change by the Tatva engine. Regulation items are flagged for professional
        review, never certified. Vastu items appear only when you asked for Vastu and set the
        facing.
      </p>
      {all.length === 0 ? (
        <p className={styles.muted}>
          No findings. Rooms are closed, reachable and meet the minimums checked.
        </p>
      ) : null}
      {groups.map((g) => (
        <section key={g.key}>
          {g.title ? <h3 className={styles.h3}>{g.title}</h3> : null}
          <ul className={styles.list}>
            {g.list.map((f, i) => (
              <li key={i}>
                <button
                  type="button"
                  className={`${styles.finding} ${styles.findingButton} ${f.severity === 'error' ? styles.sevError : f.severity === 'warning' ? styles.sevWarning : styles.sevInfo}`}
                  onClick={() => select(f)}
                >
                  <strong>{`${f.rule_id} · ${f.severity === 'error' ? 'Error' : f.severity === 'warning' ? 'Warning' : 'Note'} · ${f.basis}`}</strong>
                  <br />
                  {f.message}
                  {hiddenOf(f) ? (
                    <>
                      <br />
                      <span className={styles.caption}>{`On a hidden layer: ${hiddenOf(f)}.`}</span>
                    </>
                  ) : null}
                  {f.source ? (
                    <>
                      <br />
                      <span className={styles.caption}>{`Source: ${f.source}`}</span>
                    </>
                  ) : null}
                </button>
                <WhyButton
                  explain={() => explainFinding(f, names)}
                  findings={[f]}
                  ariaLabel={whyLabel(f, names)}
                />
              </li>
            ))}
          </ul>
        </section>
      ))}
      {waterAir.length ? (
        <section aria-label="Water and air">
          <h3 className={styles.h3}>Water and air</h3>
          <p className={styles.caption}>
            Layout guidance only. A plumber or engineer designs pipes and drainage.
          </p>
          <ul className={styles.list}>
            {waterAir.map((f, i) => (
              <li key={i}>
                <button
                  type="button"
                  className={`${styles.finding} ${styles.findingButton} ${f.severity === 'warning' ? styles.sevWarning : f.severity === 'error' ? styles.sevError : styles.sevInfo}`}
                  onClick={() => select(f)}
                >
                  <span className={styles.badge}>{BASIS_BADGE[f.basis]}</span>{' '}
                  <strong>{`${f.rule_id} · ${f.severity === 'warning' ? 'Warning' : f.severity === 'error' ? 'Error' : 'Note'}`}</strong>
                  {multi && f.level_id ? (
                    <span
                      className={styles.caption}
                    >{` · ${levels.find((l) => l.id === f.level_id)?.name ?? ''}`}</span>
                  ) : null}
                  <br />
                  {f.message}
                  <br />
                  <span className={styles.caption}>
                    {f.source ? `Source: ${f.source}` : 'Source: measured from the plan'}
                  </span>
                </button>
                <WhyButton
                  explain={() => explainFinding(f, names)}
                  findings={[f]}
                  ariaLabel={whyLabel(f, names)}
                />
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {preferences.length || vastuHint ? (
        <section aria-label="Preferences">
          <h3 className={styles.h3}>Preferences</h3>
          {vastuHint ? <p className={styles.muted}>{vastuHint}</p> : null}
          <ul className={styles.list}>
            {preferences.map((f, i) => (
              <li key={i}>
                <button
                  type="button"
                  className={`${styles.finding} ${styles.findingButton} ${styles.sevInfo}`}
                  onClick={() => select(f)}
                >
                  <span className={styles.badge}>Preference</span> <strong>{f.rule_id}</strong>
                  <br />
                  {f.message}
                  {f.source ? (
                    <>
                      <br />
                      <span className={styles.caption}>{`Source: ${f.source}`}</span>
                    </>
                  ) : null}
                </button>
                <WhyButton
                  explain={() => explainFinding(f, names)}
                  findings={[f]}
                  ariaLabel={whyLabel(f, names)}
                />
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

function Status({ ladder }: { ladder: LadderStep[] }) {
  return (
    <div className={styles.panel}>
      <h2 className={styles.h2}>Status</h2>
      <p className={styles.caption}>
        Worked out from the plan, never typed in. Each step needs the ones before it.
      </p>
      <ol className={styles.ladder}>
        {ladder.map((s) => (
          <li
            key={s.step}
            className={`${styles.rung} ${s.reached ? styles.rungReached : styles.rungLocked}`}
          >
            {s.reached ? (
              <Icon name="check" size={16} label="Reached" />
            ) : (
              <Icon name="locked" size={16} label="Not reached" />
            )}
            <span>
              <strong>{STEP_LABEL[s.step]}</strong>
              <br />
              <span className={styles.caption}>{s.reason}</span>
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

function Quantities({
  plan,
  analysis,
  units,
  doc,
  activeLevel,
  onSelect,
}: {
  plan: PlanScene;
  analysis: PlanAnalysis;
  units: Units;
  doc: PlanScene;
  activeLevel?: string;
  onSelect?: (s: SelectionSet) => void;
}) {
  // DS-015: this floor's lines (stair lines included) or the whole home's, added up by line.
  const multi = doc.levels.length > 1;
  const [scope, setScope] = useState<'floor' | 'home'>('floor');
  // DS-056: the whole-plan list (PS-1) or the bill of quantities by room.
  const [view, setView] = useState<'list' | 'rooms'>('list');
  const lines = useMemo(
    () =>
      !multi
        ? planQuantities(plan, analysis)
        : scope === 'home'
          ? planQuantitiesWholeHome(doc)
          : planQuantities(doc, analysis, activeLevel),
    [plan, analysis, doc, multi, scope, activeLevel],
  );
  void units;
  const band = plan.brief?.budget ?? 'unknown';
  return (
    <div className={styles.panel}>
      <h2 className={styles.h2}>Quantities</h2>
      <p className={styles.caption}>
        Quantities only, each with the measurement it rests on. No rates or prices: Tatva has no
        verified rate source yet, and invented prices are not shown.
      </p>
      <span className={styles.seg} role="group" aria-label="Quantities view">
        <button
          type="button"
          className={`${styles.btn} ${view === 'list' ? styles.active : ''}`}
          aria-pressed={view === 'list'}
          onClick={() => setView('list')}
        >
          Whole list
        </button>
        <button
          type="button"
          className={`${styles.btn} ${view === 'rooms' ? styles.active : ''}`}
          aria-pressed={view === 'rooms'}
          onClick={() => setView('rooms')}
        >
          By room
        </button>
      </span>
      {view === 'rooms' ? (
        <BoqView
          doc={doc}
          units={units}
          onSelectThing={onSelect ? (item) => onSelect(selectOne(item)) : undefined}
        />
      ) : null}
      {view === 'list' && multi ? (
        <span className={styles.seg} role="group" aria-label="Quantities for">
          <button
            type="button"
            className={`${styles.btn} ${scope === 'floor' ? styles.active : ''}`}
            aria-pressed={scope === 'floor'}
            onClick={() => setScope('floor')}
          >
            This floor
          </button>
          <button
            type="button"
            className={`${styles.btn} ${scope === 'home' ? styles.active : ''}`}
            aria-pressed={scope === 'home'}
            onClick={() => setScope('home')}
          >
            Whole home
          </button>
        </span>
      ) : null}
      {view === 'list' ? (
        <table className={styles.table}>
          <thead>
            <tr>
              <th scope="col">Item</th>
              <th scope="col">Qty</th>
              <th scope="col">Rests on</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => (
              <tr key={l.id}>
                <td title={l.formula}>
                  {l.item}
                  {/* DS-014: each area line says what it means and, where one exists, its source. */}
                  {l.definition && !l.id.startsWith('floor_') ? (
                    <span className={styles.qtyDefinition}>{l.definition}</span>
                  ) : null}
                </td>
                <td className={styles.num}>
                  {l.unavailable ?? `${l.quantity.toLocaleString('en-IN')} ${l.unit}`}
                </td>
                <td>{l.depends_on_state ? STATE_LABEL[l.depends_on_state] : 'Count'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      <h3 className={styles.h3}>Budget</h3>
      <p className={styles.muted}>
        {band === 'unknown'
          ? 'No budget band in the brief.'
          : `Your budget band: ${band}. This is your preference, not an estimate.`}
      </p>
      <p className={styles.caption}>
        Verified prices come only from a professional quote in a Tatva project, kept apart from any
        estimate.
      </p>
    </div>
  );
}

function Versions({
  planId,
  plan,
  onRestore,
}: {
  planId: string;
  plan: PlanScene;
  onRestore: (s: PlanScene) => void;
}) {
  // BF-080: versions are read from the browser database, so the list fills in after a moment.
  const [list, setList] = useState<StoredVersion[]>([]);
  const [label, setLabel] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void listVersions(planId).then((l) => {
      if (live) setList(l);
    });
    return () => {
      live = false;
    };
  }, [planId]);
  return (
    <div className={styles.panel}>
      <h2 className={styles.h2}>Versions</h2>
      <p className={styles.caption}>
        Named copies of the plan, kept on this device (up to 20). Your work also saves itself as you
        go.
      </p>
      <form
        className={styles.row}
        onSubmit={(e) => {
          e.preventDefault();
          const name = label || `Version ${list.length + 1}`;
          setLabel('');
          void (async () => {
            const r = await addVersion(planId, name, plan);
            setMsg(r.ok ? 'Version saved.' : r.reason);
            setList(await listVersions(planId));
          })();
        }}
      >
        <input
          className={styles.input}
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          placeholder="Name, for example Before Vastu changes"
          aria-label="Version name"
          maxLength={60}
        />
        <button type="submit" className={styles.btnPrimary}>
          Save version
        </button>
      </form>
      {msg ? (
        <p className={styles.muted} role="status">
          {msg}
        </p>
      ) : null}
      <ul className={styles.list}>
        {list.map((v) => (
          <li key={v.id} className={styles.finding}>
            <div className={styles.between}>
              <span>
                <strong>{v.label}</strong>
                <br />
                <span
                  className={styles.caption}
                >{`${new Date(v.at).toLocaleString('en-IN')} · ${v.scene.rooms.length} rooms, ${v.scene.walls.length} walls`}</span>
              </span>
            </div>
            <div className={styles.row}>
              <button type="button" className={styles.btn} onClick={() => onRestore(v.scene)}>
                Restore
              </button>
              <button
                type="button"
                className={styles.btnGhost}
                onClick={() =>
                  void deleteVersion(planId, v.id)
                    .then(() => listVersions(planId))
                    .then(setList)
                }
              >
                Delete
              </button>
            </div>
          </li>
        ))}
      </ul>
      {list.length === 0 ? <p className={styles.muted}>No named versions yet.</p> : null}
    </div>
  );
}
