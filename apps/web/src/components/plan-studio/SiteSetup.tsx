'use client';

import type { Facing, PlanNorth, PlanSite, PlanSiteEdgeClass } from '@tatva/contracts';
import {
  buildableEnvelope,
  CITY_RULE_SET_CAPTION,
  CITY_RULE_SETS,
  classifyEdges,
  NATIONAL_RULE_SET,
  NO_CITY_RULES_NOTE,
  outerSizeForEnvelope,
  readableDate,
  resolveSiteRules,
  SCREENING_NOTE,
  siteArea,
  siteFacing,
  type SiteLimit,
} from '@tatva/design';
import { useMemo, useState } from 'react';
import { SiteDrawing } from './canvas/SiteLayer';
import { area, len, type Units } from './format';
import {
  edgeLabel,
  emptySiteForm,
  formFromSite,
  orientationEdge,
  shapeFromForm,
  type SiteForm,
  siteFromForm,
} from './site-form';
import styles from './studio.module.css';

const STEPS = ['Shape', 'Roads', 'Orientation', 'Rules', 'Result'] as const;

export interface SiteSetupResult {
  site: PlanSite;
  north: PlanNorth | null;
}

/**
 * The plot setup screen (DS-018 sub-task 12): shape, roads, orientation (optional, "I don't
 * know" first), rules, and the result with the buildable area and the screening notice. It opens
 * from the brief wizard, the blank start and the inspector's plan panel. Every step works from
 * the keyboard; edges are chosen from a list as well as on the drawing.
 */
export function SiteSetup({
  units,
  initial = null,
  onDone,
  onCancel,
}: {
  units: Units;
  initial?: SiteSetupResult | null;
  onDone: (r: SiteSetupResult) => void;
  onCancel: () => void;
}) {
  const [step, setStep] = useState(0);
  const [form, setForm] = useState<SiteForm>(() =>
    initial ? formFromSite(initial.site, initial.north, units) : emptySiteForm(units),
  );
  const [error, setError] = useState<{ field: string; error: string } | null>(null);
  const set = (p: Partial<SiteForm>) => setForm((f) => ({ ...f, ...p }));

  const shape = useMemo(() => shapeFromForm(form, units), [form, units]);
  const full = useMemo(() => siteFromForm(form, units), [form, units]);
  const site = full.ok ? full.value.site : shape.ok ? shape.value : null;

  const next = () => {
    const r = step === 0 ? shapeFromForm(form, units) : siteFromForm(form, units);
    if (!r.ok) {
      setError({ field: r.field, error: r.error });
      return;
    }
    setError(null);
    setStep((s) => Math.min(STEPS.length - 1, s + 1));
  };
  const fieldError = (field: string) =>
    error && error.field === field ? <span className={styles.error}>{error.error}</span> : null;

  return (
    <div className={styles.dialogBody}>
      <ol className={styles.steps} aria-label="Plot setup steps">
        {STEPS.map((s, i) => (
          <li
            key={s}
            className={`${styles.stepPill} ${i === step ? styles.stepPillOn : ''}`}
            aria-current={i === step ? 'step' : undefined}
          >
            {`${i + 1}. ${s}`}
          </li>
        ))}
      </ol>

      {site ? (
        <SiteDrawing
          site={site}
          units={units}
          label="Plot drawing"
          activeEdge={null}
          onEdge={
            step === 1
              ? (i) =>
                  set({
                    roads:
                      i in form.roads
                        ? Object.fromEntries(
                            Object.entries(form.roads).filter(([k]) => Number(k) !== i),
                          )
                        : { ...form.roads, [i]: units === 'metric' ? '9 m' : '30 ft' },
                  })
              : undefined
          }
        />
      ) : (
        <p className={styles.caption}>The drawing appears when the shape is complete.</p>
      )}

      {step === 0 ? <ShapeStep form={form} set={set} fieldError={fieldError} /> : null}
      {step === 1 && site ? (
        <RoadsStep form={form} set={set} site={site} units={units} fieldError={fieldError} />
      ) : null}
      {step === 2 && site ? (
        <OrientationStep form={form} set={set} site={site} units={units} fieldError={fieldError} />
      ) : null}
      {step === 3 ? <RulesStep form={form} set={set} fieldError={fieldError} /> : null}
      {step === 4 && full.ok ? <ResultStep result={full.value} units={units} /> : null}
      {error && !['width', 'depth'].includes(error.field) && !error.field.includes('-') ? (
        <p className={styles.error} role="alert">
          {error.error}
        </p>
      ) : null}

      <div className={styles.between}>
        <button type="button" className={styles.btnGhost} onClick={onCancel}>
          Cancel
        </button>
        <div className={styles.row}>
          <button
            type="button"
            className={styles.btn}
            disabled={step === 0}
            onClick={() => {
              setError(null);
              setStep((s) => Math.max(0, s - 1));
            }}
          >
            Back
          </button>
          {step < STEPS.length - 1 ? (
            <button type="button" className={styles.btnPrimary} onClick={next}>
              Next
            </button>
          ) : (
            <button
              type="button"
              className={styles.btnPrimary}
              disabled={!full.ok}
              onClick={() => full.ok && onDone(full.value)}
            >
              Use this plot
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

type StepProps = {
  form: SiteForm;
  set: (p: Partial<SiteForm>) => void;
  fieldError: (field: string) => React.ReactNode;
};

function ShapeStep({ form, set, fieldError }: StepProps) {
  return (
    <>
      <fieldset className={styles.field}>
        <legend className={styles.h3}>Plot shape</legend>
        <div className={styles.chips}>
          {(
            [
              ['rectangle', 'Rectangle'],
              ['turns', 'Edges and turns'],
              ['corners', 'Corner positions'],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              className={`${styles.chip} ${form.shape === k ? styles.chipOn : ''}`}
              aria-pressed={form.shape === k}
              onClick={() => set({ shape: k })}
            >
              {label}
            </button>
          ))}
        </div>
      </fieldset>
      {form.shape === 'rectangle' ? (
        <div className={styles.grid2}>
          <label className={styles.field}>
            <span>Plot width (along the road side)</span>
            <input
              className={styles.input}
              value={form.width}
              onChange={(e) => set({ width: e.target.value })}
            />
            {fieldError('width')}
          </label>
          <label className={styles.field}>
            <span>Plot depth</span>
            <input
              className={styles.input}
              value={form.depth}
              onChange={(e) => set({ depth: e.target.value })}
            />
            {fieldError('depth')}
          </label>
        </div>
      ) : null}
      {form.shape === 'turns' ? (
        <>
          <p className={styles.caption}>
            Start at the top-left corner going right. Type each edge and the turn at its end (90 is
            a right turn, -90 a left turn). The last edge back to the start is worked out.
          </p>
          {form.turns.map((t, i) => (
            <div key={i} className={styles.grid2}>
              <label className={styles.field}>
                <span>{`Edge ${i + 1} length`}</span>
                <input
                  className={styles.input}
                  value={t.length}
                  onChange={(e) =>
                    set({
                      turns: form.turns.map((x, k) =>
                        k === i ? { ...x, length: e.target.value } : x,
                      ),
                    })
                  }
                />
                {fieldError(`turn-length-${i}`)}
              </label>
              <label className={styles.field}>
                <span>{`Turn after edge ${i + 1} (degrees)`}</span>
                <input
                  className={styles.input}
                  value={t.turn}
                  onChange={(e) =>
                    set({
                      turns: form.turns.map((x, k) =>
                        k === i ? { ...x, turn: e.target.value } : x,
                      ),
                    })
                  }
                />
                {fieldError(`turn-angle-${i}`)}
              </label>
            </div>
          ))}
          <div className={styles.row}>
            <button
              type="button"
              className={styles.btn}
              disabled={form.turns.length >= 11}
              onClick={() => set({ turns: [...form.turns, { length: '', turn: '90' }] })}
            >
              Add an edge
            </button>
            <button
              type="button"
              className={styles.btnGhost}
              disabled={form.turns.length <= 2}
              onClick={() => set({ turns: form.turns.slice(0, -1) })}
            >
              Remove the last edge
            </button>
          </div>
        </>
      ) : null}
      {form.shape === 'corners' ? (
        <>
          <p className={styles.caption}>
            Type each corner as across and down from the top-left, going round the plot. Up to 12
            corners.
          </p>
          {form.corners.map((c, i) => (
            <div key={i} className={styles.grid2}>
              <label className={styles.field}>
                <span>{`Corner ${i + 1} across`}</span>
                <input
                  className={styles.input}
                  value={c.x}
                  onChange={(e) =>
                    set({
                      corners: form.corners.map((x, k) =>
                        k === i ? { ...x, x: e.target.value } : x,
                      ),
                    })
                  }
                />
                {fieldError(`corner-x-${i}`)}
              </label>
              <label className={styles.field}>
                <span>{`Corner ${i + 1} down`}</span>
                <input
                  className={styles.input}
                  value={c.y}
                  onChange={(e) =>
                    set({
                      corners: form.corners.map((x, k) =>
                        k === i ? { ...x, y: e.target.value } : x,
                      ),
                    })
                  }
                />
                {fieldError(`corner-y-${i}`)}
              </label>
            </div>
          ))}
          <div className={styles.row}>
            <button
              type="button"
              className={styles.btn}
              disabled={form.corners.length >= 12}
              onClick={() => set({ corners: [...form.corners, { x: '', y: '' }] })}
            >
              Add a corner
            </button>
            <button
              type="button"
              className={styles.btnGhost}
              disabled={form.corners.length <= 3}
              onClick={() => set({ corners: form.corners.slice(0, -1) })}
            >
              Remove the last corner
            </button>
          </div>
        </>
      ) : null}
    </>
  );
}

function RoadsStep({
  form,
  set,
  site,
  units,
  fieldError,
}: StepProps & { site: PlanSite; units: Units }) {
  const classes = classifyEdges(site);
  return (
    <>
      <p className={styles.caption}>
        Mark the edges that meet a road (on the drawing or in this list) and type each road&apos;s
        width. A corner plot has two.
      </p>
      {!Object.keys(form.roads).length ? (
        <p className={styles.notice}>
          No road side is set, so front and rear setbacks cannot be told apart.
        </p>
      ) : null}
      <ul className={styles.list}>
        {site.plot.map((_, i) => {
          const isRoad = i in form.roads;
          const c = classes[i]!;
          return (
            <li key={i} className={styles.siteEdgeRow}>
              <label className={styles.row}>
                <input
                  type="checkbox"
                  checked={isRoad}
                  onChange={() =>
                    set({
                      roads: isRoad
                        ? Object.fromEntries(
                            Object.entries(form.roads).filter(([k]) => Number(k) !== i),
                          )
                        : { ...form.roads, [i]: units === 'metric' ? '9 m' : '30 ft' },
                    })
                  }
                />
                <span>{edgeLabel(site, i, units)}</span>
              </label>
              {isRoad ? (
                <label className={styles.field}>
                  <span>Road width</span>
                  <input
                    className={styles.input}
                    value={form.roads[i]}
                    onChange={(e) => set({ roads: { ...form.roads, [i]: e.target.value } })}
                  />
                  {fieldError(`road-${i}`)}
                </label>
              ) : null}
              <label className={styles.field}>
                <span>{`Treat as (${c.class_source === 'user' ? 'your choice' : `worked out: ${c.class}`})`}</span>
                <select
                  className={styles.select}
                  value={form.overrides[i] ?? ''}
                  onChange={(e) =>
                    set({
                      overrides: {
                        ...form.overrides,
                        [i]: (e.target.value || null) as PlanSiteEdgeClass | null,
                      },
                    })
                  }
                >
                  <option value="">Work it out</option>
                  <option value="front">Front</option>
                  <option value="rear">Rear</option>
                  <option value="side">Side</option>
                </select>
              </label>
              <label className={styles.row}>
                <input
                  type="radio"
                  name="entrance-edge"
                  checked={form.entrance === i}
                  onChange={() => set({ entrance: i })}
                />
                <span>Main entrance on this edge</span>
              </label>
            </li>
          );
        })}
      </ul>
      {form.entrance !== null ? (
        <button type="button" className={styles.btnGhost} onClick={() => set({ entrance: null })}>
          Clear the entrance edge
        </button>
      ) : null}
    </>
  );
}

function OrientationStep({
  form,
  set,
  site,
  units,
  fieldError,
}: StepProps & { site: PlanSite; units: Units }) {
  const edge = orientationEdge(site);
  return (
    <fieldset className={styles.field}>
      <legend className={styles.h3}>Which way does the road side face? (optional)</legend>
      <p className={styles.caption}>
        Tatva never guesses this. Leave it as &quot;I don&apos;t know&quot; if you are not sure.
      </p>
      <label className={styles.row}>
        <input
          type="radio"
          name="orientation"
          checked={form.orientation === 'unknown'}
          onChange={() => set({ orientation: 'unknown' })}
        />
        <span>I don&apos;t know</span>
      </label>
      <label className={styles.row}>
        <input
          type="radio"
          name="orientation"
          checked={form.orientation === 'road'}
          disabled={edge === null}
          onChange={() => set({ orientation: 'road' })}
        />
        <span>
          {edge === null
            ? 'Mark a road or the entrance edge first to answer this.'
            : `${edgeLabel(site, edge, units)} faces:`}
        </span>
      </label>
      {form.orientation === 'road' ? (
        <div className={styles.chips}>
          {(['north', 'east', 'south', 'west'] as Facing[]).map((f) => (
            <button
              key={f}
              type="button"
              className={`${styles.chip} ${form.roadFacing === f ? styles.chipOn : ''}`}
              aria-pressed={form.roadFacing === f}
              onClick={() => set({ roadFacing: f })}
            >
              {f[0]!.toUpperCase() + f.slice(1)}
            </button>
          ))}
        </div>
      ) : null}
      <label className={styles.row}>
        <input
          type="radio"
          name="orientation"
          checked={form.orientation === 'north'}
          onChange={() => set({ orientation: 'north' })}
        />
        <span>I know where north is on the drawing</span>
      </label>
      {form.orientation === 'north' ? (
        <label className={styles.field}>
          <span>North, in degrees clockwise from the top of the drawing</span>
          <input
            className={styles.input}
            value={form.northDeg}
            onChange={(e) => set({ northDeg: e.target.value })}
          />
          {fieldError('north')}
        </label>
      ) : null}
      {fieldError('orientation')}
    </fieldset>
  );
}

function RulesStep({ form, set, fieldError }: StepProps) {
  const setbackFields = (
    <div className={styles.grid3}>
      {(
        [
          ['front', 'Front setback'],
          ['rear', 'Rear setback'],
          ['side', 'Side setback'],
        ] as const
      ).map(([k, label]) => (
        <label key={k} className={styles.field}>
          <span>{label}</span>
          <input
            className={styles.input}
            value={form[k]}
            onChange={(e) => set({ [k]: e.target.value })}
          />
          {fieldError(k)}
        </label>
      ))}
    </div>
  );
  return (
    <fieldset className={styles.field}>
      <legend className={styles.h3}>Rules to screen against</legend>
      {CITY_RULE_SETS.length ? (
        CITY_RULE_SETS.map((c) => (
          <label key={c.id} className={styles.row}>
            <input
              type="radio"
              name="rules"
              checked={form.rules === 'city' && form.cityId === c.id}
              onChange={() => set({ rules: 'city', cityId: c.id })}
            />
            <span>{`${c.title} (sources read ${readableDate(c.sources_read_on)})`}</span>
          </label>
        ))
      ) : (
        <label className={styles.row}>
          <input type="radio" name="rules" checked={form.rules === 'city'} disabled />
          <span>{`A city rule set. ${NO_CITY_RULES_NOTE}`}</span>
        </label>
      )}
      {form.rules === 'city' && CITY_RULE_SETS.some((c) => c.id === form.cityId) ? (
        <p className={styles.caption}>{CITY_RULE_SET_CAPTION}</p>
      ) : null}
      <label className={styles.row}>
        <input
          type="radio"
          name="rules"
          checked={form.rules === 'national'}
          onChange={() => set({ rules: 'national' })}
        />
        <span>{`${NATIONAL_RULE_SET.title} for coverage, FAR and height (sources read ${readableDate(NATIONAL_RULE_SET.sources_read_on)}), with setbacks I type`}</span>
      </label>
      <label className={styles.row}>
        <input
          type="radio"
          name="rules"
          checked={form.rules === 'custom'}
          onChange={() => set({ rules: 'custom' })}
        />
        <span>I&apos;ll type my own setbacks and limits</span>
      </label>
      <label className={styles.row}>
        <input
          type="radio"
          name="rules"
          checked={form.rules === 'skip'}
          onChange={() => set({ rules: 'skip' })}
        />
        <span>Skip: no setbacks or limits</span>
      </label>
      {form.rules === 'national' ? (
        <>
          <p className={styles.caption}>
            National guidance is advice to states and cities, not your local rule. It has no setback
            values we could verify, so type the setbacks from your plot&apos;s zoning plan or local
            rules.
          </p>
          {setbackFields}
        </>
      ) : null}
      {form.rules === 'custom' ? (
        <>
          <p className={styles.caption}>Your numbers. Leave a limit empty to skip it.</p>
          {setbackFields}
          <div className={styles.grid2}>
            <label className={styles.field}>
              <span>Ground coverage limit (per cent)</span>
              <input
                className={styles.input}
                value={form.coverage}
                onChange={(e) => set({ coverage: e.target.value })}
              />
              {fieldError('coverage')}
            </label>
            <label className={styles.field}>
              <span>FAR limit (for example 1.8)</span>
              <input
                className={styles.input}
                value={form.far}
                onChange={(e) => set({ far: e.target.value })}
              />
              {fieldError('far')}
            </label>
            <label className={styles.field}>
              <span>Height limit</span>
              <input
                className={styles.input}
                value={form.height}
                onChange={(e) => set({ height: e.target.value })}
              />
              {fieldError('height')}
            </label>
            <label className={styles.field}>
              <span>Floors limit</span>
              <input
                className={styles.input}
                value={form.floors}
                onChange={(e) => set({ floors: e.target.value })}
              />
              {fieldError('floors')}
            </label>
          </div>
        </>
      ) : null}
    </fieldset>
  );
}

function LimitRow({ label, lim, value }: { label: string; lim: SiteLimit | null; value: string }) {
  return (
    <tr>
      <th scope="row">{label}</th>
      <td className={styles.num}>{lim ? value : 'Not set'}</td>
      <td>
        {lim ? (
          lim.url ? (
            <a href={lim.url} target="_blank" rel="noreferrer noopener">
              {lim.source}
            </a>
          ) : (
            lim.source
          )
        ) : (
          ''
        )}
      </td>
    </tr>
  );
}

export function ResultStep({ result, units }: { result: SiteSetupResult; units: Units }) {
  const { site, north } = result;
  const rules = resolveSiteRules(site);
  const env = buildableEnvelope(site, rules);
  const facing = siteFacing({ site, north });
  const pct = (v: number) => v.toLocaleString('en-IN', { maximumFractionDigits: 1 });
  return (
    <>
      <p className={styles.notice}>{SCREENING_NOTE}</p>
      <p>{`Plot area ${area(siteArea(site), units)}. Rules: ${rules.title}.`}</p>
      {env.ok ? (
        <p>
          {`Buildable area after setbacks: ${area(env.area_mm2, units)}.`}
          {env.rectangle
            ? ` Largest outer size for a generated plan: ${len(outerSizeForEnvelope(env.rectangle).width_mm, units)} by ${len(outerSizeForEnvelope(env.rectangle).depth_mm, units)}.`
            : ' This plot shape needs the next layout engine for generated plans; you can still draw.'}
        </p>
      ) : (
        <p className={styles.error}>{env.reason}</p>
      )}
      <table className={styles.table}>
        <caption className={styles.caption}>Setbacks used, edge by edge</caption>
        <thead>
          <tr>
            <th scope="col">Edge</th>
            <th scope="col">Treated as</th>
            <th scope="col">Setback</th>
          </tr>
        </thead>
        <tbody>
          {env.edges.map((e) => (
            <tr key={e.edge_index}>
              <th scope="row">{edgeLabel(site, e.edge_index, units)}</th>
              <td>{`${e.class} (${e.class_source === 'user' ? 'your choice' : 'worked out'})`}</td>
              <td className={styles.num}>{e.rule_id ? len(e.setback_mm, units) : 'None set'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <table className={styles.table}>
        <caption className={styles.caption}>Limits and their sources</caption>
        <tbody>
          <LimitRow
            label="Ground coverage"
            lim={rules.ground_coverage_pct}
            value={
              rules.ground_coverage_pct ? `${pct(rules.ground_coverage_pct.value)} per cent` : ''
            }
          />
          <LimitRow label="FAR" lim={rules.far} value={rules.far ? String(rules.far.value) : ''} />
          <LimitRow
            label="Height"
            lim={rules.max_height_mm}
            value={rules.max_height_mm ? len(rules.max_height_mm.value, units) : ''}
          />
          <LimitRow
            label="Floors"
            lim={rules.max_floors}
            value={rules.max_floors ? String(rules.max_floors.value) : ''}
          />
        </tbody>
      </table>
      {rules.ambiguities.map((a) => (
        <p key={a.parameter} className={styles.notice}>
          {`Two rules could apply here: ${a.rows.map((r) => `${r.rule_id} (${r.value})`).join(' and ')}. This check is skipped until you choose one (type your own number instead).`}
        </p>
      ))}
      {rules.unavailable ? <p className={styles.notice}>{rules.unavailable}</p> : null}
      {rules.notes.map((n) => (
        <p key={n} className={styles.caption}>
          {n}
        </p>
      ))}
      <p className={styles.caption}>
        {facing.facing
          ? `The entrance edge faces ${facing.label}.`
          : `Facing not known: ${facing.reason}`}
      </p>
      <p className={styles.notice}>{SCREENING_NOTE}</p>
    </>
  );
}
