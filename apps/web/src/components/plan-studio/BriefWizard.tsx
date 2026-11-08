'use client';

import {
  type PlanBrief,
  type PlanFinding,
  PlanScene as PlanSceneSchema,
  type PlanScene,
} from '@tatva/contracts';
import {
  analysePlan,
  applyPlanCommand,
  checkBrief,
  checkBriefOnSite,
  generatePlansOnSite,
  NON_RECTANGLE_ENVELOPE,
  DEFAULT_BRIEF,
  type GeneratedVariant,
  type GeneratedVariantV2,
  type GenerationStageV2,
  generatePlans,
  generatePlansV2,
  TOO_LONG,
  interiorPoint,
  parseBrief,
  planBounds,
  validatePlan,
} from '@tatva/design';
import { useState } from 'react';
import { area, len, lenBoth } from './format';
import { SiteSetup, type SiteSetupResult } from './SiteSetup';
import styles from './studio.module.css';

const STEPS = ['Home', 'Rooms', 'People', 'Preferences', 'Review'] as const;

const STAGE_LABEL: Record<GenerationStageV2, string> = {
  reading_brief: 'Reading the brief',
  zoning: 'Zoning public, service and private areas',
  sizing_rooms: 'Sizing rooms from the India room table',
  building_walls: 'Building walls',
  placing_doors_windows: 'Placing doors and windows',
  scoring: 'Scoring the layout',
  checking: 'Checking rules',
};

/** DS-019: the label on every layout card (nothing else says "AI generated"). */
export const ENGINE_LABEL = 'Tatva layout engine (rule based, no AI)';
export const SCORE_NOTE =
  'The score adds six parts, each out of 100: room sizes against the brief, rooms that should touch, outside walls for daylight, passage space, room shapes and plumbing rooms together. The weights are Tatva assumptions, not a rule and not a measure of what you will like.';
export const VASTU_NOTE = 'A preference, not a building rule.';
export const VASTU_NEEDS_FACING = 'Set which way the plot faces to see Vastu preferences.';

const isV2 = (v: GeneratedVariant | GeneratedVariantV2): v is GeneratedVariantV2 =>
  'engine' in v && v.engine === 'v2';

/** DS-019: the score, reasons and Vastu line under a v2 layout card (text, not only a graphic). */
export function VariantScore({
  variant,
  vastuAsked,
}: {
  variant: GeneratedVariantV2;
  vastuAsked: boolean;
}) {
  const good = variant.reasons.filter((r) => r.tone === 'good');
  const bad = variant.reasons.filter((r) => r.tone === 'bad');
  const shown = [...good.slice(0, bad.length ? 2 : 3), ...bad.slice(0, 1)];
  return (
    <div className={styles.scoreBlock}>
      <p className={styles.scoreLine}>
        <strong>{`Score ${variant.score} out of 100`}</strong>
      </p>
      <details>
        <summary className={styles.muted}>How this is scored</summary>
        <p className={styles.caption}>{SCORE_NOTE}</p>
        <ul className={styles.list} aria-label={`Score parts for layout ${variant.key}`}>
          {variant.components.map((c) => (
            <li key={c.key} className={styles.caption}>
              {`${c.label}: ${c.value} out of 100 (weight ${c.weight})`}
            </li>
          ))}
        </ul>
      </details>
      <ul className={styles.list} aria-label={`Why layout ${variant.key}`}>
        {shown.map((r) => (
          <li key={r.text} className={r.tone === 'good' ? styles.caption : styles.muted}>
            {`${r.tone === 'good' ? 'Good: ' : 'To weigh: '}${r.text}`}
          </li>
        ))}
      </ul>
      {vastuAsked ? (
        variant.vastu ? (
          <div>
            <p className={styles.caption}>
              {`Vastu preferences: ${variant.vastu.met} of ${variant.vastu.of} met. ${VASTU_NOTE}`}
            </p>
            <ul className={styles.list} aria-label={`Vastu preferences for layout ${variant.key}`}>
              {variant.vastu.items.map((i) => (
                <li key={i.id} className={styles.muted}>
                  {`${i.met ? 'Met' : 'Not met'}: ${i.text}`}
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <p className={styles.muted}>{VASTU_NEEDS_FACING}</p>
        )
      ) : null}
    </div>
  );
}

export function PlanThumb({ scene, label }: { scene: PlanScene; label: string }) {
  const an = analysePlan(scene);
  const b = planBounds(scene, 600);
  return (
    <svg
      className={styles.thumb}
      viewBox={`${b.minX} ${b.minY} ${b.maxX - b.minX} ${b.maxY - b.minY}`}
      role="img"
      aria-label={label}
    >
      {an.rooms.map((r) =>
        r.polygon ? (
          <polygon
            key={r.room.id}
            className={styles.thumbRoom}
            points={r.polygon.map((p) => `${p.x},${p.y}`).join(' ')}
          />
        ) : null,
      )}
      {an.rooms.map((r) => {
        if (!r.polygon) return null;
        const p = interiorPoint(r.polygon);
        return (
          <text
            key={`t${r.room.id}`}
            className={styles.thumbText}
            x={p.x}
            y={p.y}
            fontSize={Math.max(220, (b.maxX - b.minX) / 40)}
            textAnchor="middle"
          >
            {r.room.name.replace(' bedroom', ' bed').replace('Bathroom', 'Bath')}
          </text>
        );
      })}
    </svg>
  );
}

function Counter({
  label,
  value,
  min,
  max,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (v: number) => void;
}) {
  return (
    <div className={styles.field}>
      <span>{label}</span>
      <div className={styles.row}>
        <button
          type="button"
          className={styles.iconBtn}
          aria-label={`Fewer ${label.toLowerCase()}`}
          disabled={value <= min}
          onClick={() => onChange(value - 1)}
        >
          −
        </button>
        <output aria-live="polite">{value}</output>
        <button
          type="button"
          className={styles.iconBtn}
          aria-label={`More ${label.toLowerCase()}`}
          disabled={value >= max}
          onClick={() => onChange(value + 1)}
        >
          +
        </button>
      </div>
    </div>
  );
}

function toggle<T>(list: T[], v: T): T[] {
  return list.includes(v) ? list.filter((x) => x !== v) : [...list, v];
}

interface Generated {
  variant: GeneratedVariant | GeneratedVariantV2;
  findings: PlanFinding[];
}

export function BriefWizard({
  onDone,
  onCancel,
  defaultEngine = 'v1',
}: {
  onDone: (scene: PlanScene) => void;
  onCancel: () => void;
  /** DS-019: the default layout engine (`PLAN_GENERATOR_V2=on` mirrors the API setting). */
  defaultEngine?: 'v1' | 'v2';
}) {
  const [step, setStep] = useState(0);
  const [brief, setBrief] = useState<PlanBrief>(DEFAULT_BRIEF);
  const [unit, setUnit] = useState<'m' | 'ft'>('ft');
  const [w, setW] = useState('30');
  const [d, setD] = useState('40');
  const [describe, setDescribe] = useState('');
  const [heard, setHeard] = useState<string[] | null>(null);
  const [stages, setStages] = useState<string[]>([]);
  const [result, setResult] = useState<Generated[] | null>(null);
  const [refused, setRefused] = useState<{ reason: string; suggestion: string } | null>(null);
  const [pick, setPick] = useState<string | null>(null);
  const [sizeError, setSizeError] = useState<string | null>(null);
  // DS-018: the plot setup (optional), and whether its screen is showing.
  const [site, setSite] = useState<SiteSetupResult | null>(null);
  const [siteOpen, setSiteOpen] = useState(false);
  // DS-019: which layout engine runs, and why some layouts are missing.
  const [engine, setEngine] = useState<'v1' | 'v2'>(defaultEngine);
  const [problems, setProblems] = useState<string[]>([]);

  const set = (p: Partial<PlanBrief>) => setBrief((b) => ({ ...b, ...p }));
  const toMm = (v: string) => Math.round((Number(v) * (unit === 'm' ? 1_000 : 304.8)) / 50) * 50;

  const applySize = (): boolean => {
    const wm = toMm(w);
    const dm = toMm(d);
    if (
      !Number.isFinite(wm) ||
      !Number.isFinite(dm) ||
      wm < 3_000 ||
      dm < 3_000 ||
      wm > 60_000 ||
      dm > 60_000
    ) {
      setSizeError('Type both sizes, between 3 m and 60 m (10 ft and 196 ft).');
      return false;
    }
    setSizeError(null);
    set({ plot_width_mm: wm, plot_depth_mm: dm });
    return true;
  };

  const readDescription = () => {
    const r = parseBrief(describe, brief);
    setBrief(r.brief);
    const unitW = r.brief.plot_width_mm / (unit === 'm' ? 1_000 : 304.8);
    const unitD = r.brief.plot_depth_mm / (unit === 'm' ? 1_000 : 304.8);
    setW(String(Math.round(unitW * 10) / 10));
    setD(String(Math.round(unitD * 10) / 10));
    setHeard([
      ...r.understood.map((x) => `Understood: ${x}`),
      ...r.ignored.map((x) => `Not handled in this version: ${x}`),
    ]);
  };

  const generate = (use: 'v1' | 'v2' = engine) => {
    const seen: string[] = [];
    setStages([]);
    setResult(null);
    setRefused(null);
    setProblems([]);
    // Generation runs here in the browser; each stage is reported by the engine as it happens.
    const stage = (s: GenerationStageV2, v: string | null) => {
      seen.push(`${STAGE_LABEL[s]}${v ? ` (layout ${v})` : ''}`);
    };
    let res: ReturnType<typeof generatePlansV2> | ReturnType<typeof generatePlans>;
    if (use === 'v2') {
      const v2 = generatePlansV2({ brief, site: site?.site ?? null }, stage);
      setProblems(v2.problems);
      res = v2;
    } else res = site ? generatePlansOnSite(brief, site.site, stage) : generatePlans(brief, stage);
    setStages(seen);
    if (!res.ok) {
      setRefused({ reason: res.reason, suggestion: res.suggestion });
      return;
    }
    const list = res.variants.map((variant) => ({
      variant,
      findings: validatePlan(variant.scene),
    }));
    setResult(list);
    setPick(list[0]?.variant.key ?? null);
  };

  const onSite = site ? checkBriefOnSite(brief, site.site) : null;
  const precheck: { ok: true } | { ok: false; reason: string; suggestion: string } = !onSite
    ? checkBrief(brief)
    : !onSite.ok
      ? onSite
      : engine === 'v2'
        ? { ok: true }
        : !onSite.outer
          ? { ok: false, reason: NON_RECTANGLE_ENVELOPE, suggestion: '' }
          : brief.plot_width_mm > onSite.outer.width_mm ||
              brief.plot_depth_mm > onSite.outer.depth_mm
            ? {
                ok: false,
                reason: `The outer size is larger than the buildable area allows (${lenBoth(onSite.outer.width_mm)} by ${lenBoth(onSite.outer.depth_mm)}).`,
                suggestion: 'Use the pre-filled size or smaller, or change the setbacks.',
              }
            : { ok: true };

  const useSite = (r: SiteSetupResult) => {
    setSite(r);
    setSiteOpen(false);
    const c = checkBriefOnSite(brief, r.site);
    if (c.ok && c.outer) {
      const per = unit === 'm' ? 1_000 : 304.8;
      const dp = unit === 'm' ? 100 : 10;
      setW(String(Math.floor((c.outer.width_mm / per) * dp) / dp));
      setD(String(Math.floor((c.outer.depth_mm / per) * dp) / dp));
      set({ home: 'independent_house' });
    }
  };

  if (siteOpen)
    return (
      <SiteSetup
        units={unit === 'm' ? 'metric' : 'imperial'}
        initial={site}
        onCancel={() => setSiteOpen(false)}
        onDone={useSite}
      />
    );

  return (
    <div className={styles.dialogBody}>
      <div className={styles.between}>
        <h2 className={styles.h2}>Generate a plan from your brief</h2>
        <button type="button" className={styles.btnGhost} onClick={onCancel}>
          Cancel
        </button>
      </div>
      <ol className={styles.steps} aria-label="Steps">
        {STEPS.map((s, i) => (
          <li
            key={s}
            className={`${styles.stepPill} ${i === step ? styles.stepPillOn : ''}`}
            aria-current={i === step ? 'step' : undefined}
          >
            {`${i + 1}. ${s}`}
          </li>
        ))}
        <li className={`${styles.stepPill} ${step === 5 ? styles.stepPillOn : ''}`}>6. Layouts</li>
      </ol>

      {step === 0 ? (
        <>
          <label className={styles.field}>
            <span>Describe your home in a line (optional). I fill the form; you check it.</span>
            <textarea
              className={styles.textarea}
              maxLength={300}
              value={describe}
              onChange={(e) => setDescribe(e.target.value)}
              placeholder="For example: 3BHK, 30 x 40 ft, east facing, pooja room, open kitchen, parents live with us"
            />
          </label>
          <div className={styles.row}>
            <button
              type="button"
              className={styles.btn}
              disabled={!describe.trim()}
              onClick={readDescription}
            >
              Fill the form from this
            </button>
            <span className={styles.caption}>A fixed reader on this device, not an AI model.</span>
          </div>
          {heard ? (
            <ul className={styles.list}>
              {heard.map((h) => (
                <li key={h} className={styles.muted}>
                  {h}
                </li>
              ))}
            </ul>
          ) : null}
          <fieldset className={styles.field}>
            <legend className={styles.h3}>Home</legend>
            <div className={styles.chips}>
              <button
                type="button"
                className={`${styles.chip} ${brief.home === 'apartment' ? styles.chipOn : ''}`}
                aria-pressed={brief.home === 'apartment'}
                onClick={() => set({ home: 'apartment' })}
              >
                Apartment or flat
              </button>
              <button
                type="button"
                className={`${styles.chip} ${brief.home === 'independent_house' ? styles.chipOn : ''}`}
                aria-pressed={brief.home === 'independent_house'}
                onClick={() => set({ home: 'independent_house' })}
              >
                Independent house
              </button>
            </div>
          </fieldset>
          <div className={styles.grid3}>
            <label className={styles.field}>
              <span>{brief.home === 'apartment' ? 'Flat width (outer)' : 'Buildable width'}</span>
              <input
                className={styles.input}
                inputMode="decimal"
                value={w}
                onChange={(e) => setW(e.target.value)}
              />
            </label>
            <label className={styles.field}>
              <span>{brief.home === 'apartment' ? 'Flat depth (outer)' : 'Buildable depth'}</span>
              <input
                className={styles.input}
                inputMode="decimal"
                value={d}
                onChange={(e) => setD(e.target.value)}
              />
            </label>
            <label className={styles.field}>
              <span>Unit</span>
              <select
                className={styles.select}
                value={unit}
                onChange={(e) => setUnit(e.target.value as 'm' | 'ft')}
              >
                <option value="ft">Feet</option>
                <option value="m">Metres</option>
              </select>
            </label>
          </div>
          {brief.home === 'independent_house' ? (
            <div className={styles.row}>
              <button type="button" className={styles.btn} onClick={() => setSiteOpen(true)}>
                {site ? 'Edit plot shape, roads and rules' : 'Set up plot shape, roads and rules'}
              </button>
              {site ? (
                <button type="button" className={styles.btnGhost} onClick={() => setSite(null)}>
                  Stop using the plot
                </button>
              ) : null}
            </div>
          ) : null}
          {site && onSite ? (
            <p className={onSite.ok && onSite.outer ? styles.caption : styles.notice}>
              {!onSite.ok
                ? `${onSite.reason} ${onSite.suggestion}`
                : onSite.outer
                  ? `Sizes pre-filled from the buildable area: at most ${len(onSite.outer.width_mm, unit === 'm' ? 'metric' : 'imperial')} by ${len(onSite.outer.depth_mm, unit === 'm' ? 'metric' : 'imperial')}. Screening only: confirm with your local authority.`
                  : engine === 'v2'
                    ? 'The new layout engine lays out rooms inside this plot shape. Screening only: confirm with your local authority.'
                    : `${NON_RECTANGLE_ENVELOPE} Or choose "Try the new layout engine" on the review step.`}
            </p>
          ) : null}
          {sizeError ? (
            <p className={styles.error}>{sizeError}</p>
          ) : (
            <p
              className={styles.caption}
            >{`${lenBoth(toMm(w) || 0)} by ${lenBoth(toMm(d) || 0)}. ${brief.home === 'independent_house' && !site ? 'Without a plot set up, setbacks are not applied: enter the area you can build on.' : ''}`}</p>
          )}
          <label className={styles.field}>
            <span>The entrance side faces</span>
            <select
              className={styles.select}
              value={brief.facing ?? ''}
              onChange={(e) => set({ facing: (e.target.value || null) as PlanBrief['facing'] })}
            >
              <option value="">I do not know</option>
              <option value="north">North</option>
              <option value="east">East</option>
              <option value="south">South</option>
              <option value="west">West</option>
            </select>
          </label>
        </>
      ) : null}

      {step === 1 ? (
        <>
          <div className={styles.chips}>
            {[1, 2, 3, 4].map((n) => (
              <button
                key={n}
                type="button"
                className={`${styles.chip} ${brief.bedrooms === n ? styles.chipOn : ''}`}
                aria-pressed={brief.bedrooms === n}
                onClick={() => set({ bedrooms: n, bathrooms: Math.max(1, Math.min(4, n)) })}
              >
                {`${n}BHK`}
              </button>
            ))}
          </div>
          <div className={styles.grid2}>
            <Counter
              label="Bedrooms"
              value={brief.bedrooms}
              min={1}
              max={4}
              onChange={(v) => set({ bedrooms: v })}
            />
            <Counter
              label="Bathrooms"
              value={brief.bathrooms}
              min={1}
              max={4}
              onChange={(v) => set({ bathrooms: v })}
            />
          </div>
          <p className={styles.caption}>
            With two or more bathrooms, the first goes inside the master bedroom and the last is
            common.
          </p>
          <fieldset className={styles.field}>
            <legend className={styles.h3}>Kitchen</legend>
            <div className={styles.chips}>
              <button
                type="button"
                className={`${styles.chip} ${brief.kitchen === 'closed' ? styles.chipOn : ''}`}
                aria-pressed={brief.kitchen === 'closed'}
                onClick={() => set({ kitchen: 'closed' })}
              >
                Closed kitchen
              </button>
              <button
                type="button"
                className={`${styles.chip} ${brief.kitchen === 'open' ? styles.chipOn : ''}`}
                aria-pressed={brief.kitchen === 'open'}
                onClick={() => set({ kitchen: 'open' })}
              >
                Open to dining
              </button>
            </div>
          </fieldset>
          <fieldset className={styles.field}>
            <legend className={styles.h3}>Also include</legend>
            <div className={styles.chips}>
              {(
                [
                  ['pooja', 'Pooja room'],
                  ['study', 'Study'],
                  ['utility', 'Utility (wash area)'],
                  ['store', 'Store'],
                  ['balcony', 'Balcony'],
                  ['foyer', 'Foyer'],
                ] as [PlanBrief['extras'][number], string][]
              ).map(([k, l]) => (
                <button
                  key={k}
                  type="button"
                  className={`${styles.chip} ${brief.extras.includes(k) ? styles.chipOn : ''}`}
                  aria-pressed={brief.extras.includes(k)}
                  onClick={() => set({ extras: toggle(brief.extras, k) })}
                >
                  {l}
                </button>
              ))}
            </div>
          </fieldset>
        </>
      ) : null}

      {step === 2 ? (
        <fieldset className={styles.field}>
          <legend className={styles.h3}>Who lives here and what matters</legend>
          <div className={styles.chips}>
            {(
              [
                ['elders', 'Elders at home'],
                ['children', 'Children'],
                ['work_from_home', 'Work from home'],
                ['storage', 'More storage'],
                ['large_living', 'Bigger living room'],
                ['large_bedrooms', 'Bigger bedrooms'],
              ] as [PlanBrief['priorities'][number], string][]
            ).map(([k, l]) => (
              <button
                key={k}
                type="button"
                className={`${styles.chip} ${brief.priorities.includes(k) ? styles.chipOn : ''}`}
                aria-pressed={brief.priorities.includes(k)}
                onClick={() => set({ priorities: toggle(brief.priorities, k) })}
              >
                {l}
              </button>
            ))}
          </div>
          <p className={styles.caption}>
            Bigger rooms take space from the others; the checks show what that costs.
          </p>
        </fieldset>
      ) : null}

      {step === 3 ? (
        <>
          <label className={styles.row}>
            <input
              type="checkbox"
              checked={brief.vastu}
              disabled={!brief.facing}
              onChange={(e) => set({ vastu: e.target.checked })}
            />
            <span>Show Vastu preferences</span>
          </label>
          <p className={styles.caption}>
            {brief.facing
              ? 'Vastu notes are preferences, never building rules, and never stop a plan.'
              : 'Vastu needs the direction your entrance faces. Set it in step 1 if you know it; Tatva does not guess.'}
          </p>
          <label className={styles.field}>
            <span>Budget band (your preference, not a price)</span>
            <select
              className={styles.select}
              value={brief.budget}
              onChange={(e) => set({ budget: e.target.value as PlanBrief['budget'] })}
            >
              <option value="unknown">Not sure yet</option>
              <option value="essential">Essential</option>
              <option value="comfort">Comfort</option>
              <option value="premium">Premium</option>
              <option value="luxury">Luxury</option>
            </select>
          </label>
        </>
      ) : null}

      {step === 4 ? (
        <>
          <table className={styles.table}>
            <tbody>
              <tr>
                <th scope="row">Home</th>
                <td>{`${brief.home === 'apartment' ? 'Apartment' : 'Independent house'}, ${lenBoth(brief.plot_width_mm)} by ${lenBoth(brief.plot_depth_mm)} (${area(brief.plot_width_mm * brief.plot_depth_mm, 'metric')})`}</td>
                <td>
                  <button type="button" className={styles.btnGhost} onClick={() => setStep(0)}>
                    Edit
                  </button>
                </td>
              </tr>
              <tr>
                <th scope="row">Entrance faces</th>
                <td>{brief.facing ?? 'Not given'}</td>
                <td />
              </tr>
              <tr>
                <th scope="row">Rooms</th>
                <td>{`${brief.bedrooms} bedrooms, ${brief.bathrooms} bathrooms, ${brief.kitchen} kitchen${brief.extras.length ? `, ${brief.extras.join(', ')}` : ''}`}</td>
                <td>
                  <button type="button" className={styles.btnGhost} onClick={() => setStep(1)}>
                    Edit
                  </button>
                </td>
              </tr>
              <tr>
                <th scope="row">Priorities</th>
                <td>
                  {brief.priorities.length
                    ? brief.priorities.join(', ').replace(/_/g, ' ')
                    : 'None'}
                </td>
                <td>
                  <button type="button" className={styles.btnGhost} onClick={() => setStep(2)}>
                    Edit
                  </button>
                </td>
              </tr>
              <tr>
                <th scope="row">Vastu, budget</th>
                <td>{`${brief.vastu ? 'Vastu on' : 'Vastu off'}, budget ${brief.budget}`}</td>
                <td>
                  <button type="button" className={styles.btnGhost} onClick={() => setStep(3)}>
                    Edit
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
          <label className={styles.row}>
            <input
              type="checkbox"
              checked={engine === 'v2'}
              onChange={(e) => setEngine(e.target.checked ? 'v2' : 'v1')}
            />
            <span>
              {defaultEngine === 'v2' ? 'Use the new layout engine' : 'Try the new layout engine'}
            </span>
          </label>
          <p className={styles.caption}>
            {engine === 'v2'
              ? 'The new engine searches many layouts by fixed rules, scores each one and says why. It also fills angled and stepped plots. Rule based, no AI.'
              : 'The simpler engine slices the home into bands. Rule based, no AI.'}
          </p>
          {!precheck.ok ? (
            <p className={styles.error}>{`${precheck.reason} ${precheck.suggestion}`}</p>
          ) : (
            <p className={styles.caption}>
              Up to three layouts are made by the Tatva engine on this device, from fixed rules. The
              same brief always gives the same layouts. Interior sizes are estimates until you check
              them.
            </p>
          )}
        </>
      ) : null}

      {step === 5 ? (
        <>
          <details>
            <summary
              className={styles.muted}
            >{`The engine ran ${stages.length} steps on this device`}</summary>
            <ol className={styles.progress} aria-label="What the engine did">
              {stages.map((s, i) => (
                <li key={i}>{`✓ ${s}`}</li>
              ))}
            </ol>
          </details>
          {refused ? (
            <div className={styles.row}>
              <p className={styles.error}>
                {refused.reason === TOO_LONG ? TOO_LONG : `${refused.reason} ${refused.suggestion}`}
              </p>
              {engine === 'v2' ? (
                <button
                  type="button"
                  className={styles.btn}
                  onClick={() => {
                    setEngine('v1');
                    generate('v1');
                  }}
                >
                  Use the simpler layout engine
                </button>
              ) : null}
            </div>
          ) : null}
          {result && problems.length ? (
            <p className={styles.notice} role="note">
              {`Fewer than three layouts: ${problems.join(' ')}`}
            </p>
          ) : null}
          {result ? (
            <div className={styles.grid3}>
              {result.map(({ variant, findings }) => {
                const an = analysePlan(variant.scene);
                const carpet = an.rooms.reduce((s, r) => s + r.net_area_mm2, 0);
                const warn = findings.filter((f) => f.severity === 'warning').length;
                const err = findings.filter((f) => f.severity === 'error').length;
                return (
                  <div key={variant.key} className={styles.cardWrap}>
                    <button
                      type="button"
                      className={`${styles.card} ${pick === variant.key ? styles.cardSelected : ''}`}
                      aria-pressed={pick === variant.key}
                      onClick={() => setPick(variant.key)}
                    >
                      <PlanThumb
                        scene={variant.scene}
                        label={`Layout ${variant.key}: ${variant.title}`}
                      />
                      <span className={styles.cardTitle}>{`${variant.key}. ${variant.title}`}</span>
                      <span className={styles.caption}>{variant.description}</span>
                      <span
                        className={styles.muted}
                      >{`${area(carpet, 'metric')} inside walls · ${variant.scene.rooms.length} spaces`}</span>
                      <span
                        className={`${styles.badge} ${err ? styles.badgeErr : warn ? styles.badgeWarn : styles.badgeOk}`}
                      >
                        {err
                          ? `${err} errors`
                          : warn
                            ? `${warn} warnings to review`
                            : 'No warnings'}
                      </span>
                      <span className={styles.caption}>{ENGINE_LABEL}</span>
                    </button>
                    {isV2(variant) ? (
                      <VariantScore variant={variant} vastuAsked={brief.vastu} />
                    ) : null}
                  </div>
                );
              })}
            </div>
          ) : null}
        </>
      ) : null}

      <div className={styles.between}>
        <button
          type="button"
          className={styles.btn}
          disabled={step === 0}
          onClick={() => setStep((s) => Math.max(0, s - 1))}
        >
          Back
        </button>
        {step < 4 ? (
          <button
            type="button"
            className={styles.btnPrimary}
            onClick={() => {
              if (step === 0 && !applySize()) return;
              setStep((s) => s + 1);
            }}
          >
            Next
          </button>
        ) : step === 4 ? (
          <button
            type="button"
            className={styles.btnPrimary}
            disabled={!precheck.ok}
            onClick={() => {
              setStep(5);
              generate();
            }}
          >
            {engine === 'v2' ? 'Generate layouts' : 'Generate 3 layouts'}
          </button>
        ) : (
          <button
            type="button"
            className={styles.btnPrimary}
            disabled={!result || !pick}
            onClick={() => {
              const chosen = result?.find((r) => r.variant.key === pick);
              if (chosen && PlanSceneSchema.safeParse(chosen.variant.scene).success)
                onDone(
                  site?.north
                    ? applyPlanCommand(chosen.variant.scene, {
                        type: 'set_north',
                        north: site.north,
                      })
                    : chosen.variant.scene,
                );
            }}
          >
            Open this layout
          </button>
        )}
      </div>
    </div>
  );
}
