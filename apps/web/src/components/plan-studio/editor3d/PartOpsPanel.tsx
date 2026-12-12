'use client';

import type { PartSpecParams, PlanScene } from '@tatva/contracts';
import {
  CUTOUT_SHAPES,
  type CutoutShape,
  MIRROR_AXES,
  type MirrorAxis,
  partOpValues,
  type PartOpKey,
  type PlanCommand,
} from '@tatva/design';
import { Icon } from '@tatva/icons/web';
import { type FormEvent, type ReactNode, useId, useState } from 'react';
import { len, parseTypedLength, type Units } from '../format';
import studio from '../studio.module.css';
import { INSPECTOR_COPY, rangeWords } from './inspector3d';
import styles from './inspector3d.module.css';
import {
  MIRROR_WORDS,
  OPS_COPY as C,
  opRange,
  opRefusal,
  opsSummary,
  SHAPE_WORDS,
} from './part-ops';

type Run = (c: PlanCommand | PlanCommand[]) => void;
type Outcome =
  { kind: 'refused'; message: string; rule: string | null } | { kind: 'applied'; what: string };
type Outcomes = Record<string, Outcome | null>;

/** A length field: whole mm sent, the person's units shown. Empty means "worked out" where allowed. */
function LengthInput({
  label,
  value,
  onChange,
  testId,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  testId: string;
  placeholder?: string;
}) {
  return (
    <label className={styles.field}>
      <span>{label}</span>
      <input
        className={studio.input}
        value={value}
        inputMode="decimal"
        data-testid={testId}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}

/** Reads a typed length in the person's units and checks the key's range (from `PART_OP_DEFS`). */
function readLength(
  text: string,
  label: string,
  key: PartOpKey,
  units: Units,
): { value: number } | { problem: string } {
  const mm = parseTypedLength(text, units);
  if (mm === null) return { problem: INSPECTOR_COPY.unreadable(label, units) };
  const v = Math.round(mm);
  const r = opRange(key);
  if (v < r.min || v > r.max)
    return { problem: INSPECTOR_COPY.range(label, rangeWords(r.min, r.max, units, 'mm')) };
  return { value: v };
}

function readCount(
  text: string,
  label: string,
  key: PartOpKey,
): { value: number } | { problem: string } {
  const t = text.trim();
  if (!/^\d+$/.test(t)) return { problem: INSPECTOR_COPY.notWhole(label) };
  const v = Number(t);
  const r = opRange(key);
  if (v < r.min || v > r.max)
    return { problem: INSPECTOR_COPY.range(label, rangeWords(r.min, r.max, 'metric', 'count')) };
  return { value: v };
}

/** One operation's form: its fields, an Apply button and the outcome line (status or refusal). */
function OpForm({
  title,
  testId,
  hint,
  disabled,
  outcome,
  onSubmit,
  children,
}: {
  title: string;
  testId: string;
  hint: string;
  disabled: boolean;
  outcome: Outcome | null;
  onSubmit: () => void;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <form
      className={`${styles.group} ${styles.opForm}`}
      aria-labelledby={`${id}-t`}
      data-testid={`part-op-${testId}`}
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        onSubmit();
      }}
    >
      <h3 id={`${id}-t`} className={styles.legend}>
        {title}
      </h3>
      <fieldset className={styles.opFields} disabled={disabled}>
        {children}
      </fieldset>
      {hint ? <p className={studio.caption}>{hint}</p> : null}
      <button type="submit" className={studio.btn} disabled={disabled}>
        {C.apply}
      </button>
      {outcome?.kind === 'refused' ? (
        <p className={studio.error} role="alert" data-testid={`part-op-${testId}-refusal`}>
          <Icon name="status-warning" size={16} />
          {outcome.message}
          {outcome.rule ? <span className={styles.opRule}> {C.rule(outcome.rule)}</span> : null}
        </p>
      ) : outcome?.kind === 'applied' ? (
        <p className={studio.caption} role="status" data-testid={`part-op-${testId}-status`}>
          <Icon name="status-info" size={16} />
          {C.applied(outcome.what)}
        </p>
      ) : null}
    </form>
  );
}

/**
 * AHS-P05.6 (doc 23 section 5.7): the Operations tab for the selected modelled piece. Four forms
 * (round edges, array, cut-out, mirror); each Apply is tried on a copy of the plan first, so the
 * family's own rules refuse it with their reason and rule id before anything is sent, then it is
 * sent as one `edit_part_params` through the editor's `run` (one undo step). Professional only;
 * the shell hides the tab in Simple, below 1024 px and for a viewer.
 */
export function PartOpsPanel({
  plan,
  furnitureId,
  units,
  run,
  viewOnly,
}: {
  plan: PlanScene;
  furnitureId: string | null;
  units: Units;
  run: Run;
  viewOnly: boolean;
}) {
  // The outcome lines live here, not in the forms: an applied change refills the forms (their key
  // changes) and its status line must stay. A new piece starts with none.
  const [outcomes, setOutcomes] = useState<{ id: string | null; map: Outcomes }>({
    id: furnitureId,
    map: {},
  });
  const shown = outcomes.id === furnitureId ? outcomes.map : {};
  const setOutcome = (op: string, o: Outcome | null) =>
    setOutcomes((s) => ({
      id: furnitureId,
      map: { ...(s.id === furnitureId ? s.map : {}), [op]: o },
    }));
  const f = furnitureId ? plan.furniture.find((x) => x.id === furnitureId) : undefined;
  if (viewOnly) return <p className={studio.caption}>{C.viewOnly}</p>;
  if (!f) return <p className={studio.caption}>{C.none}</p>;
  if (!f.part_spec) return <p className={studio.caption}>{C.plain}</p>;
  // Keyed by the piece and its params, so an undo or a change elsewhere refills every field.
  return (
    <PieceOps
      key={`${f.id}:${JSON.stringify(f.part_spec.params)}`}
      plan={plan}
      furnitureId={f.id}
      units={units}
      run={run}
      outcomes={shown}
      setOutcome={setOutcome}
    />
  );
}

function PieceOps({
  plan,
  furnitureId,
  units,
  run,
  outcomes,
  setOutcome: set,
}: {
  plan: PlanScene;
  furnitureId: string;
  units: Units;
  run: Run;
  outcomes: Outcomes;
  setOutcome: (op: string, o: Outcome | null) => void;
}) {
  const f = plan.furniture.find((x) => x.id === furnitureId)!;
  const v = partOpValues(f.part_spec!.params);
  const locked = f.locked;
  const lenText = (mm: number | null) => (mm === null ? '' : len(mm, units));
  const [round, setRound] = useState(lenText(v.round_mm));
  const [count, setCount] = useState(String(v.array_count));
  const [gap, setGap] = useState(lenText(v.array_gap_mm));
  const [shape, setShape] = useState<CutoutShape>(v.cutout?.shape ?? 'none');
  const [cw, setCw] = useState(lenText(v.cutout?.width_mm ?? 200));
  const [cd, setCd] = useState(lenText(v.cutout?.depth_mm ?? 100));
  const [cx, setCx] = useState(lenText(v.cutout?.x_mm ?? null));
  const [cy, setCy] = useState(lenText(v.cutout?.y_mm ?? null));
  const [mirror, setMirror] = useState<MirrorAxis>(v.mirror);

  /** Tries the params on a copy, then sends them as one command; a refusal sends nothing. */
  const send = (op: string, what: string, params: PartSpecParams) => {
    const cmd: PlanCommand = { type: 'edit_part_params', furniture_id: f.id, params };
    const why = opRefusal(plan, cmd);
    if (why) return set(op, { kind: 'refused', ...why });
    set(op, { kind: 'applied', what });
    run(cmd);
  };
  const problem = (op: string, message: string) =>
    set(op, { kind: 'refused', message, rule: null });

  const summary = opsSummary(f, units);
  return (
    <section className={styles.ops} aria-label={C.title} data-testid="part-ops">
      <div className={styles.actions}>
        <span className={styles.tag} data-testid="part-ops-label">
          <Icon name="status-info" size={16} />
          {C.previewLabel}
        </span>
        {locked ? (
          <span className={styles.tag}>
            <Icon name="locked" size={16} />
            {INSPECTOR_COPY.locked}
          </span>
        ) : null}
      </div>
      {locked ? <p className={studio.caption}>{C.locked}</p> : null}
      <p className={studio.caption} data-testid="part-ops-current">
        {`${C.current}: ${summary.length ? summary.join('; ') : C.nothingApplied}`}
      </p>
      <div className={styles.opGrid}>
        <OpForm
          title={C.round}
          testId="round"
          hint={C.roundHint}
          disabled={locked}
          outcome={outcomes.round ?? null}
          onSubmit={() => {
            const r = readLength(round, C.roundRadius, 'op_round_edges', units);
            if ('problem' in r) return problem('round', r.problem);
            send('round', C.round, { op_round_edges: r.value });
          }}
        >
          <LengthInput
            label={C.roundRadius}
            value={round}
            onChange={setRound}
            testId="part-op-round-radius"
          />
        </OpForm>

        <OpForm
          title={C.array}
          testId="array"
          hint={C.arrayHint}
          disabled={locked}
          outcome={outcomes.array ?? null}
          onSubmit={() => {
            const n = readCount(count, C.arrayCount, 'op_array_count');
            if ('problem' in n) return problem('array', n.problem);
            const g = readLength(gap || '0', C.arrayGap, 'op_array_gap', units);
            if ('problem' in g) return problem('array', g.problem);
            send('array', C.array, { op_array_count: n.value, op_array_gap: g.value });
          }}
        >
          <div className={styles.pair}>
            <label className={styles.field}>
              <span>{C.arrayCount}</span>
              <input
                className={studio.input}
                value={count}
                inputMode="numeric"
                data-testid="part-op-array-count"
                onChange={(e) => setCount(e.target.value)}
              />
            </label>
            <LengthInput
              label={C.arrayGap}
              value={gap}
              onChange={setGap}
              testId="part-op-array-gap"
            />
          </div>
        </OpForm>

        <OpForm
          title={C.cutout}
          testId="cutout"
          hint={C.cutoutHint}
          disabled={locked}
          outcome={outcomes.cutout ?? null}
          onSubmit={() => {
            if (shape === 'none') return send('cutout', C.cutout, { op_cutout_shape: 'none' });
            const wLabel = shape === 'round' ? C.cutoutDiameter : C.cutoutWidth;
            const w = readLength(cw, wLabel, 'op_cutout_width', units);
            if ('problem' in w) return problem('cutout', w.problem);
            const params: PartSpecParams = { op_cutout_shape: shape, op_cutout_width: w.value };
            if (shape === 'rectangle') {
              const d = readLength(cd, C.cutoutDepth, 'op_cutout_depth', units);
              if ('problem' in d) return problem('cutout', d.problem);
              params.op_cutout_depth = d.value;
            }
            for (const [text, label, key] of [
              [cx, C.cutoutX, 'op_cutout_x'],
              [cy, C.cutoutY, 'op_cutout_y'],
            ] as const) {
              // An empty centre is the middle of the top; a centre once typed cannot be emptied,
              // so the person types the middle instead (the panel shows it).
              if (!text.trim()) continue;
              const p = readLength(text, label, key, units);
              if ('problem' in p) return problem('cutout', p.problem);
              params[key] = p.value;
            }
            send('cutout', C.cutout, params);
          }}
        >
          <label className={styles.field}>
            <span>{C.cutoutShape}</span>
            <select
              className={studio.select}
              value={shape}
              data-testid="part-op-cutout-shape"
              onChange={(e) => setShape(e.target.value as CutoutShape)}
            >
              {CUTOUT_SHAPES.map((s) => (
                <option key={s} value={s}>
                  {SHAPE_WORDS[s]}
                </option>
              ))}
            </select>
          </label>
          {shape !== 'none' ? (
            <div className={styles.pair}>
              <LengthInput
                label={shape === 'round' ? C.cutoutDiameter : C.cutoutWidth}
                value={cw}
                onChange={setCw}
                testId="part-op-cutout-width"
              />
              {shape === 'rectangle' ? (
                <LengthInput
                  label={C.cutoutDepth}
                  value={cd}
                  onChange={setCd}
                  testId="part-op-cutout-depth"
                />
              ) : null}
              <LengthInput
                label={C.cutoutX}
                value={cx}
                onChange={setCx}
                testId="part-op-cutout-x"
                placeholder={INSPECTOR_COPY.auto}
              />
              <LengthInput
                label={C.cutoutY}
                value={cy}
                onChange={setCy}
                testId="part-op-cutout-y"
                placeholder={INSPECTOR_COPY.auto}
              />
            </div>
          ) : null}
        </OpForm>

        <OpForm
          title={C.mirror}
          testId="mirror"
          hint=""
          disabled={locked}
          outcome={outcomes.mirror ?? null}
          onSubmit={() => send('mirror', C.mirror, { op_mirror: mirror })}
        >
          <label className={styles.field}>
            <span>{C.mirrorAxis}</span>
            <select
              className={studio.select}
              value={mirror}
              data-testid="part-op-mirror-axis"
              onChange={(e) => setMirror(e.target.value as MirrorAxis)}
            >
              {MIRROR_AXES.map((a) => (
                <option key={a} value={a}>
                  {MIRROR_WORDS[a]}
                </option>
              ))}
            </select>
          </label>
        </OpForm>
      </div>
      <p className={studio.caption}>{C.previewNote}</p>
    </section>
  );
}
