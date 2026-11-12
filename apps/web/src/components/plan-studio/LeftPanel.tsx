'use client';

import type { PlanFinding, PlanScene, PlanStatusStep } from '@tatva/contracts';
import {
  EDIT_EXAMPLES,
  type EditPreview,
  type LadderStep,
  type PlanAnalysis,
  type PlanCommand,
  isLayerVisible,
  layerOfId,
  parsePlanEdit,
  SYSTEM_LAYER_NAME,
  levelLabel,
  levelsByElevation,
  planQuantities,
  planQuantitiesWholeHome,
  previewCommands,
  selectionFromIds,
  type SelectionSet,
  singleItem,
  vastuNote,
} from '@tatva/design';
import { Check, Lock } from 'lucide-react';
import { type KeyboardEvent, useId, useMemo, useState } from 'react';
import { BoqView } from './BoqView';
import { STATE_LABEL, STEP_LABEL, type Units } from './format';
import { LayersPanel } from './LayersPanel';
import { PlanOutline } from './PlanOutline';
import { addVersion, deleteVersion, listVersions, type StoredVersion } from './store';
import styles from './studio.module.css';

export type LeftTab =
  'assistant' | 'checks' | 'status' | 'quantities' | 'versions' | 'layers' | 'outline';

const TABS: { id: LeftTab; label: string }[] = [
  { id: 'assistant', label: 'Assistant' },
  { id: 'checks', label: 'Checks' },
  { id: 'status', label: 'Status' },
  { id: 'quantities', label: 'Quantities' },
  { id: 'versions', label: 'Versions' },
  { id: 'layers', label: 'Layers' },
  // DS-030: the plan as text.
  { id: 'outline', label: 'Plan list' },
];

interface Message {
  me: boolean;
  text: string;
}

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
  onSelect,
  onRestore,
  status,
  outlineHeadingId,
  doc,
  activeLevel,
  onLevelFinding,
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
  onSelect: (s: SelectionSet) => void;
  onRestore: (scene: PlanScene) => void;
  /** DS-030: for the plan list. */
  status: PlanStatusStep;
  outlineHeadingId: string;
  /** DS-015: the whole plan (all floors) and the floor on screen; a finding on another floor
   * switches to it. Absent: `plan` is the whole plan. */
  doc?: PlanScene;
  activeLevel?: string;
  onLevelFinding?: (levelId: string, elementIds: string[]) => void;
}) {
  const whole = doc ?? plan;
  const errors = findings.filter((f) => f.severity === 'error').length;
  const warnings = findings.filter((f) => f.severity === 'warning').length;
  // DS-030: the tabs pattern (WAI-ARIA): one tab stop, arrow keys, Home and End move between tabs.
  const base = useId();
  const tabId = (t: LeftTab) => `${base}-tab-${t}`;
  const panelId = `${base}-panel`;
  const onTabKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    const i = TABS.findIndex((t) => t.id === tab);
    const next =
      e.key === 'ArrowRight' || e.key === 'ArrowDown'
        ? (i + 1) % TABS.length
        : e.key === 'ArrowLeft' || e.key === 'ArrowUp'
          ? (i - 1 + TABS.length) % TABS.length
          : e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? TABS.length - 1
              : -1;
    if (next < 0) return;
    e.preventDefault();
    const t = TABS[next]!.id;
    onTab(t);
    requestAnimationFrame(() => document.getElementById(tabId(t))?.focus());
  };
  return (
    <>
      <div className={styles.tabs} role="tablist" aria-label="Plan tools">
        {TABS.map((t) => (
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
        {tab === 'assistant' ? <Assistant plan={plan} selection={selection} run={run} /> : null}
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
        {tab === 'status' ? <Status ladder={ladder} /> : null}
        {tab === 'quantities' ? (
          <Quantities
            plan={plan}
            analysis={analysis}
            units={units}
            doc={whole}
            activeLevel={activeLevel}
          />
        ) : null}
        {tab === 'versions' ? (
          <Versions planId={planId} plan={whole} onRestore={onRestore} />
        ) : null}
        {tab === 'layers' ? <LayersPanel plan={plan} run={run} /> : null}
        {tab === 'outline' ? (
          <PlanOutline
            plan={plan}
            analysis={analysis}
            findings={findings}
            status={status}
            headingId={outlineHeadingId}
            onSelect={onSelect}
          />
        ) : null}
      </div>
    </>
  );
}

function Assistant({
  plan,
  selection,
  run,
}: {
  plan: PlanScene;
  selection: SelectionSet;
  run: (c: PlanCommand | PlanCommand[]) => void;
}) {
  const [messages, setMessages] = useState<Message[]>([
    {
      me: false,
      text: 'Tell me one change at a time. I turn it into exact edits, show you the numbers, and change nothing until you press Apply.',
    },
  ]);
  const [text, setText] = useState('');
  const [pending, setPending] = useState<{
    commands: PlanCommand[];
    preview: EditPreview;
    summary: string;
  } | null>(null);
  const one = singleItem(selection);
  const selectedRoom = one?.kind === 'room' ? one.id : null;

  const send = (value: string) => {
    const t = value.trim();
    if (!t) return;
    setText('');
    const parsed = parsePlanEdit(t, plan, selectedRoom);
    const next: Message[] = [...messages, { me: true, text: t }];
    if (!parsed.ok) {
      setPending(null);
      setMessages([...next, { me: false, text: parsed.reason }]);
      return;
    }
    const preview = previewCommands(plan, parsed.commands);
    if (!preview.ok) {
      setPending(null);
      setMessages([
        ...next,
        { me: false, text: `${parsed.summary} That cannot be done: ${preview.error}` },
      ]);
      return;
    }
    setPending({ commands: parsed.commands, preview, summary: parsed.summary });
    setMessages([...next, { me: false, text: parsed.summary }]);
  };

  return (
    <div className={`${styles.panel} ${styles.panelGrow}`}>
      <div className={styles.chat} aria-live="polite">
        {messages.map((m, i) => (
          <p key={i} className={m.me ? styles.bubbleMe : styles.bubbleAi}>
            {m.text}
          </p>
        ))}
      </div>
      {pending ? (
        <div className={styles.preview}>
          <strong>Proposed change</strong>
          <ul className={styles.list}>
            {pending.preview.lines.map((l, i) => (
              <li key={i} className={styles.muted}>
                {l}
              </li>
            ))}
          </ul>
          <div className={styles.row}>
            <button
              type="button"
              className={styles.btnPrimary}
              onClick={() => {
                run(pending.commands);
                setMessages((m) => [
                  ...m,
                  { me: false, text: 'Applied. The checks have run again; Undo takes it back.' },
                ]);
                setPending(null);
              }}
            >
              Apply
            </button>
            <button
              type="button"
              className={styles.btn}
              onClick={() => {
                setPending(null);
                setMessages((m) => [...m, { me: false, text: 'Discarded. Nothing changed.' }]);
              }}
            >
              Discard
            </button>
          </div>
        </div>
      ) : null}
      <form
        className={styles.field}
        onSubmit={(e) => {
          e.preventDefault();
          send(text);
        }}
      >
        <label className={styles.srOnly} htmlFor="assistant-input">
          Ask for a change
        </label>
        <textarea
          id="assistant-input"
          className={styles.textarea}
          value={text}
          maxLength={300}
          placeholder={
            selectedRoom
              ? 'For example: make it 300 mm wider'
              : 'For example: make the kitchen 300 mm wider'
          }
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              send(text);
            }
          }}
        />
        <div className={styles.between}>
          <span className={styles.caption}>{`${text.length}/300`}</span>
          <button type="submit" className={styles.btnPrimary} disabled={!text.trim()}>
            Send
          </button>
        </div>
      </form>
      <div className={styles.chips}>
        {EDIT_EXAMPLES.slice(0, 5).map((x) => (
          <button key={x} type="button" className={styles.chip} onClick={() => send(x)}>
            {x}
          </button>
        ))}
      </div>
      <p className={styles.caption}>
        This assistant reads a fixed set of phrases and runs in your browser. A hosted AI model is
        not connected yet (a founder decision). Either way, the AI never draws geometry: the Tatva
        engine does, and every change is checked.
      </p>
    </div>
  );
}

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
  const sorted = all.filter((f) => f.basis !== 'preference');
  const preferences = all.filter((f) => f.basis === 'preference');
  const vastuHint = vastuNote(plan);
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
              </li>
            ))}
          </ul>
        </section>
      ))}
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
              <Check size={16} aria-label="Reached" />
            ) : (
              <Lock size={16} aria-label="Not reached" />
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
}: {
  plan: PlanScene;
  analysis: PlanAnalysis;
  units: Units;
  doc: PlanScene;
  activeLevel?: string;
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
      {view === 'rooms' ? <BoqView doc={doc} units={units} /> : null}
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
  const [list, setList] = useState<StoredVersion[]>(() => listVersions(planId));
  const [label, setLabel] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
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
          const r = addVersion(planId, label || `Version ${list.length + 1}`, plan);
          setMsg(r.ok ? 'Version saved.' : r.reason);
          setList(listVersions(planId));
          setLabel('');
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
                onClick={() => {
                  deleteVersion(planId, v.id);
                  setList(listVersions(planId));
                }}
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
