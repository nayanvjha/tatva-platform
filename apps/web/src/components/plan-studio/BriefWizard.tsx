'use client';

import {
  PlanBrief as PlanBriefSchema,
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
  NON_RECTANGLE_ENVELOPE,
  DEFAULT_BRIEF,
  HOME_TYPOLOGIES,
  HOME_TYPOLOGY_ORDER,
  isPlottedHome,
  activeVastuPreferences,
  sourceLine,
  DEFAULT_VASTU_RULES,
  VASTU_ID_TO_LEGACY,
  VASTU_GENERATING_TEXT,
  vastuAlternativeText,
  VASTU_NOTE,
  VASTU_PREFERENCE_NOTE,
  VASTU_PREFERENCES,
  type GeneratedVariant,
  type GeneratedVariantMF,
  type GeneratedVariantV2,
  type GenerationStageMF,
  type GenerationStageV2,
  generateHome,
  isMultiFloorBrief,
  LEVEL_NAMES,
  TOO_LONG,
  explainVariant,
  cannotFitWords,
  type CannotFit,
  attachOrder,
  PARKING_SIZE_NOTE,
  parkingSizeWords,
  type GenerateHomeResult,
  vastuResultWords,
} from '@tatva/design';
import { useEffect, useRef, useState } from 'react';
import { FloorRooms, floorsProblem, FloorsStep, withFloorSummary } from './FloorsStep';
import { HONESTY_LABELS } from './honesty';
import { DescribeStep } from './DescribeStep';
import { readBriefFrom, usePlanInterpretersContext } from './model-path';
import { coverageLine } from './canvas/OpenSpace';
import { area, len, lenBoth } from './format';
import { SiteSetup, type SiteSetupResult } from './SiteSetup';
import styles from './studio.module.css';
import { WhyButton } from './WhyPanel';
import { PlanThumb } from './PlanThumb';

// BF-050: PlanThumb lives in its own file; re-exported here so existing imports keep working.
export { PlanThumb };

/** DS-021: an independent house gets a Floors step after Home; a flat stays on one floor.
 * DS-051: every plotted home (independent house, row house, villa) gets the Floors step. */
/** DS-044: "Describe your home" comes first; Next skips it for anyone who prefers the form. */
const STEPS_FLAT = ['Describe', 'Home', 'Rooms', 'People', 'Preferences', 'Review'] as const;
const STEPS_HOUSE = [
  'Describe',
  'Home',
  'Floors',
  'Rooms',
  'People',
  'Preferences',
  'Review',
] as const;
type StepName = (typeof STEPS_HOUSE)[number] | 'Layouts';

const STAGE_LABEL: Record<GenerationStageV2 | GenerationStageMF, string> = {
  reading_brief: 'Reading the brief',
  placing_stair: 'Placing the stair on every floor',
  stacking: 'Stacking wet rooms over each other',
  zoning: 'Zoning public, service and private areas',
  sizing_rooms: 'Sizing rooms from the India room table',
  building_walls: 'Building walls',
  placing_doors_windows: 'Placing doors and windows',
  scoring: 'Scoring the layout',
  checking: 'Checking rules',
};

/** DS-019: the label on every layout card (nothing else says "AI generated"). BF-043: the layout
 * honesty label from `honesty.ts` (BF-020), imported, never retyped. */
export const ENGINE_LABEL = HONESTY_LABELS.layout;
/** BF-046 (section 14): generateHome threw; nothing was changed and the brief is kept. */
export const GENERATE_FAILED = 'Tatva could not make layouts just now. Nothing was changed.';
/** BF-043: shown when the engine removed layouts with an important problem (never a count). */
export const CHECKED_MORE =
  'Tatva checked more layouts and is showing only the ones that pass every important check.';
/** BF-043: how many relax suggestions the refusal shows. */
export const RELAX_SHOWN = 3;
export const SCORE_NOTE =
  'The score adds six parts, each out of 100: room sizes against the brief, rooms that should touch, outside walls for daylight, passage space, room shapes and plumbing rooms together. The weights are Tatva assumptions, not a rule and not a measure of what you will like.';
// BF-191: the note comes from the engine (`generate-v2/vastu-score.ts`), not a copy here.
export { VASTU_NOTE };
export const VASTU_NEEDS_FACING = 'Set which way the plot faces to see Vastu preferences.';
/** BF-193 requirement 13: the wizard's Vastu line while no direction is set. */
export const VASTU_WIZARD_NO_DIRECTION =
  'Not evaluated until you set a direction. Set which way the entrance faces in step 1 if you know it; Tatva does not guess.';
/** BF-192: the heading over an option's Vastu conflicts (choices, not failures). */
export const VASTU_CONFLICTS_HEADING = 'Why some Vastu preferences are not met';

/** BF-191: the wizard's preference list, read from the engine's default rules through the legacy
 * map, so a brief keeps storing the `PL-VASTU-nn` ids generator v1 and v2 read. */
const WIZARD_VASTU_PREFERENCES = DEFAULT_VASTU_RULES.map((r) =>
  VASTU_PREFERENCES.find((p) => p.id === VASTU_ID_TO_LEGACY[r.id])!,
);

type AnyVariant = GeneratedVariant | GeneratedVariantV2 | GeneratedVariantMF;
const isV2 = (v: AnyVariant): v is GeneratedVariantV2 | GeneratedVariantMF =>
  'engine' in v && v.engine === 'v2';
const isMF = (v: AnyVariant): v is GeneratedVariantMF => 'core' in v;

/** DS-021: the whole-home score note for homes on two or three floors. */
export const HOME_SCORE_NOTE =
  "For a home on two or three floors the score is mostly the floors' own scores (the six parts above, averaged over the floors), plus wet rooms stacked over each other, where the stair starts and arrives, and how the rooms upstairs are reached. The weights are Tatva assumptions, not a rule and not a measure of what you will like.";

/** DS-019: the score, reasons and Vastu line under a v2 layout card (text, not only a graphic).
 * DS-021: also a home on two or three floors (whole-home parts, plain notes). */
export function VariantScore({
  variant,
  vastuAsked,
}: {
  variant: Pick<GeneratedVariantV2, 'key' | 'score' | 'vastu'> &
    Partial<Pick<GeneratedVariantV2, 'vastu_summary' | 'vastu_conflicts'>> & {
      components: { key: string; label: string; value: number; weight: number }[];
      reasons: { tone: 'good' | 'bad' | 'info'; text: string }[];
    };
  vastuAsked: boolean;
}) {
  const good = variant.reasons.filter((r) => r.tone === 'good');
  const bad = variant.reasons.filter((r) => r.tone === 'bad');
  const notes = variant.reasons.filter((r) => r.tone === 'info');
  const shown = [...good.slice(0, bad.length ? 2 : 3), ...bad.slice(0, 1)];
  const home = variant.components.some((c) => c.key === 'wet_stacking');
  return (
    <div className={styles.scoreBlock}>
      <p className={styles.scoreLine}>
        <strong>{`Score ${variant.score} out of 100`}</strong>
      </p>
      <details>
        <summary className={styles.muted}>How this is scored</summary>
        <p className={styles.caption}>{SCORE_NOTE}</p>
        {home ? <p className={styles.caption}>{HOME_SCORE_NOTE}</p> : null}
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
        {notes.map((r) => (
          <li key={r.text} className={styles.muted}>
            {`Note: ${r.text}`}
          </li>
        ))}
      </ul>
      {vastuAsked ? (
        variant.vastu_summary && !variant.vastu ? (
          <p className={styles.muted}>{variant.vastu_summary}</p>
        ) : variant.vastu ? (
          <div>
            <p className={styles.caption}>
              {variant.vastu_summary
                ? `${variant.vastu_summary}${variant.vastu.label ? ` ${vastuResultWords(variant.vastu.label)}.` : ''} ${VASTU_NOTE}${home ? ' Checked on the ground floor only.' : ''}`
                : `Vastu preferences: ${variant.vastu.met} of ${variant.vastu.of} met. ${VASTU_NOTE}${home ? ' Checked on the ground floor only.' : ''}`}
            </p>
            {variant.vastu_conflicts?.length ? (
              <div>
                <p className={styles.caption}>{VASTU_CONFLICTS_HEADING}</p>
                <ul
                  className={styles.list}
                  aria-label={`Vastu preferences not met for layout ${variant.key}`}
                >
                  {variant.vastu_conflicts.map((c) => (
                    <li key={c.rule_id} className={styles.muted}>
                      {c.text}
                      {c.alternatives.map((a) => (
                        <span key={a.cost} className={styles.caption}>
                          {` ${vastuAlternativeText(a)}`}
                        </span>
                      ))}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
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

/**
 * BF-042: why a home cannot fit, in plain words from the engine's CannotFit (the limit, its
 * source, and the changes that would fit). Text lines for now; buttons arrive with BF-050.
 */
export function CannotFitBlock({ cf }: { cf: CannotFit }) {
  const words = cannotFitWords(cf);
  return (
    <div className={styles.openSpaceNote} aria-label="Why this does not fit">
      {words.map((w) => (
        <p key={w} className={styles.openSpaceNote}>
          {w}
        </p>
      ))}
      {cf.limit ? <p className={styles.openSpaceNote}>{`Source: ${cf.limit.source}`}</p> : null}
      {cf.relax_suggestions.length ? (
        <>
          <p className={styles.openSpaceNote}>Changes that would fit:</p>
          <ul className={styles.list} aria-label="Changes that would fit">
            {cf.relax_suggestions.slice(0, RELAX_SHOWN).map((r) => (
              <li key={r.kind + r.label} className={styles.caption}>
                {r.label}
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </div>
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
  variant: AnyVariant;
  findings: PlanFinding[];
}

/** BF-032: one engine stage in the words the Layouts step lists ("Placing rooms (layout A)"). */
export function stageText(
  s: GenerationStageV2 | GenerationStageMF,
  v: string | null,
  l?: string | null,
): string {
  const floor = l ? LEVEL_NAMES[Number(l.slice(1)) - 1]?.toLowerCase() : null;
  return `${STAGE_LABEL[s]}${v ? ` (layout ${v}${floor ? `, ${floor}` : ''})` : ''}`;
}

/** BF-032: layouts already made from the conversation (`startDesigns`), so they are not made twice. */
export interface WizardLayouts {
  home: Extract<GenerateHomeResult, { ok: true }>;
  stages: string[];
}

export function BriefWizard({
  onDone,
  onCancel,
  defaultEngine = 'v2',
  mode = 'advanced',
  initialText,
  initialBrief,
  startAt,
  initialLayouts,
}: {
  onDone: (scene: PlanScene) => void;
  onCancel: () => void;
  /** DS-019: the default layout engine. BF-046 (D-BF-0460): v2 unless the page says v1. */
  defaultEngine?: 'v1' | 'v2';
  /**
   * BF-046 (D-BF-0462): BF-011's editing mode. Simple shows no engine choice, no engine words and
   * no scores; Advanced keeps them and offers "Use the simpler layout engine" on the Layouts step.
   */
  mode?: 'simple' | 'advanced';
  /** BF-012 (D-BF-0120): the home screen's words, the Describe step's starting text. */
  initialText?: string;
  /**
   * BF-032 (D-BF-0320): the brief from the conversation's requirements. With `startAt:
   * 'Layouts'` the wizard opens at its Layouts step with this brief; absent, nothing changes.
   */
  initialBrief?: PlanBrief;
  startAt?: 'Layouts';
  /** BF-032: the layouts already made for `initialBrief`; without them the step makes them. */
  initialLayouts?: WizardLayouts;
}) {
  // BF-110: the describe step's reader from the chosen interpreter (the fixed reader while off).
  const readBrief = readBriefFrom(usePlanInterpretersContext().brief);
  const opening = startAt === 'Layouts' && initialBrief ? initialBrief : null;
  const [step, setStep] = useState(() =>
    opening ? (isPlottedHome(opening.home) ? STEPS_HOUSE : STEPS_FLAT).length : 0,
  );
  const [brief, setBrief] = useState<PlanBrief>(opening ?? DEFAULT_BRIEF);
  const [unit, setUnit] = useState<'m' | 'ft'>('ft');
  const [w, setW] = useState(() =>
    opening ? String(Math.round((opening.plot_width_mm / 304.8) * 10) / 10) : '30',
  );
  const [d, setD] = useState(() =>
    opening ? String(Math.round((opening.plot_depth_mm / 304.8) * 10) / 10) : '40',
  );
  const seeded = opening && initialLayouts ? initialLayouts : null;
  const [stages, setStages] = useState<string[]>(seeded?.stages ?? []);
  const [result, setResult] = useState<Generated[] | null>(
    seeded
      ? seeded.home.options.map((o) => ({ variant: o.variant, findings: o.soft_findings }))
      : null,
  );
  const [refused, setRefused] = useState<{
    reason: string;
    suggestion: string;
    cannot_fit?: CannotFit;
  } | null>(null);
  const [pick, setPick] = useState<string | null>(() => result?.[0]?.variant.key ?? null);
  const [sizeError, setSizeError] = useState<string | null>(null);
  // DS-018: the plot setup (optional), and whether its screen is showing.
  const [site, setSite] = useState<SiteSetupResult | null>(null);
  const [siteOpen, setSiteOpen] = useState(false);
  // DS-019: which layout engine runs, and why some layouts are missing.
  const [engine, setEngine] = useState<'v1' | 'v2'>(defaultEngine);
  const [problems, setProblems] = useState<string[]>(seeded?.home.problems ?? []);
  // BF-043: whether the engine removed layouts with a hard finding (said in words, never a count).
  const [checkedMore, setCheckedMore] = useState(() => (seeded?.home.removed.count ?? 0) > 0);
  // BF-046: generateHome threw; the brief is kept and the step offers Try again.
  const [failed, setFailed] = useState(false);
  const simple = mode === 'simple';
  // BF-046: focus returns to the Layouts heading after the engine fallback reruns.
  const layoutsHeading = useRef<HTMLHeadingElement>(null);

  const set = (p: Partial<PlanBrief>) => setBrief((b) => ({ ...b, ...p }));
  // DS-021: steps by name (a flat has no Floors step).
  const steps: readonly StepName[] = isPlottedHome(brief.home) ? STEPS_HOUSE : STEPS_FLAT;
  const name: StepName = steps[step] ?? 'Layouts';
  const at = (n: StepName) => (n === 'Layouts' ? steps.length : steps.indexOf(n));
  const multi = isMultiFloorBrief(brief);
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

  /** DS-044: the describe step changed the brief; the plot sizes follow only the person's own. */
  const fromDescribe = (b: PlanBrief, plotFromPerson: boolean) => {
    setBrief(b);
    const per = unit === 'm' ? 1_000 : 304.8;
    if (plotFromPerson) {
      setW(String(Math.round((b.plot_width_mm / per) * 10) / 10));
      setD(String(Math.round((b.plot_depth_mm / per) * 10) / 10));
    } else {
      setW('');
      setD('');
    }
  };

  const generate = (use: 'v1' | 'v2' = engine) => {
    const seen: string[] = [];
    setStages([]);
    setResult(null);
    setRefused(null);
    setProblems([]);
    setCheckedMore(false);
    setFailed(false);
    // Generation runs here in the browser; each stage is reported by the engine as it happens.
    const stage = (
      s: GenerationStageV2 | GenerationStageMF,
      v: string | null,
      l?: string | null,
    ) => {
      seen.push(stageText(s, v, l));
    };
    // BF-043: every layout comes through `generateHome`, which routes two or three floors to the
    // multi-floor path and one floor to the engine chosen here, removes any layout with a hard
    // finding and refuses with the engine's reason and calculated numbers.
    // BF-192: the person's Vastu answer shapes the layouts, and the progress words say so.
    if (brief.vastu) seen.push(VASTU_GENERATING_TEXT);
    let res: GenerateHomeResult;
    try {
      res = generateHome(multi ? withFloorSummary(brief) : brief, site?.site ?? null, {
        engine: use,
        onStage: stage,
      });
    } catch {
      // BF-046 (section 14): nothing was changed and the brief stays as it is.
      setStages([]);
      setFailed(true);
      return;
    }
    setStages(seen);
    setCheckedMore(res.ok && res.removed.count > 0);
    if (!res.ok) {
      if ('cannot_fit' in res) {
        setProblems(res.problems);
        setRefused({
          reason: res.reason,
          suggestion: res.suggestion,
          cannot_fit: res.cannot_fit,
        });
      } else
        setRefused({
          reason: res.reason ?? 'Some details of the home are missing.',
          suggestion: res.suggestion ?? '',
        });
      return;
    }
    setProblems(res.problems);
    const list = res.options.map((o) => ({ variant: o.variant, findings: o.soft_findings }));
    setResult(list);
    setPick(list[0]?.variant.key ?? null);
  };

  // BF-032: opened at Layouts with a brief and no layouts yet: make them once, as Review does.
  const madeOnOpen = useRef(false);
  useEffect(() => {
    if (madeOnOpen.current || !opening || seeded) return;
    madeOnOpen.current = true;
    generate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onSite = site ? checkBriefOnSite(brief, site.site) : null;
  const floorIssue = multi ? floorsProblem(brief) : null;
  // BF-044: the contract's plain words for attached bathrooms over the bathrooms or bedrooms,
  // shown next to the stepper (Next waits until it is fixed).
  const attachedIssue = (() => {
    if (brief.attached_baths === undefined) return null;
    const p = PlanBriefSchema.safeParse(brief);
    return p.success
      ? null
      : (p.error.issues.find((i) => i.path[0] === 'attached_baths')?.message ?? null);
  })();
  const setParking = (cars: 0 | 1 | 2) =>
    setBrief((b) => {
      const { parking_cars: _p, ...rest } = b;
      return cars ? { ...rest, parking_cars: cars } : rest;
    });
  // The attached count the fixed rule gives when the person has not set one.
  const attachedShown =
    brief.attached_baths ??
    attachOrder(
      Array.from({ length: brief.bedrooms }, (_, i) => `bed${i + 1}`),
      brief.bathrooms,
      undefined,
      null,
    ).length;
  const parkingPicker = (
    <fieldset className={styles.field}>
      <legend className={styles.h3}>Parking</legend>
      <div className={styles.chips}>
        {(
          [
            [0, 'None'],
            [1, 'Parking for 1 car'],
            [2, 'Parking for 2 cars'],
          ] as const
        ).map(([n, l]) => (
          <button
            key={n}
            type="button"
            className={`${styles.chip} ${(brief.parking_cars ?? 0) === n ? styles.chipOn : ''}`}
            aria-pressed={(brief.parking_cars ?? 0) === n}
            onClick={() => setParking(n)}
          >
            {l}
          </button>
        ))}
      </div>
      {brief.parking_cars ? (
        <p className={styles.caption}>
          {`Car porch on the road side, ${parkingSizeWords(brief.parking_cars, unit)} inside. ${PARKING_SIZE_NOTE}`}
        </p>
      ) : null}
    </fieldset>
  );
  const precheck: { ok: true } | { ok: false; reason: string; suggestion: string } = multi
    ? floorIssue
      ? { ok: false, reason: floorIssue, suggestion: '' }
      : { ok: true }
    : !onSite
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
      set({ home: isPlottedHome(brief.home) ? brief.home : 'independent_house' });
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
        {steps.map((s, i) => (
          <li
            key={s}
            className={`${styles.stepPill} ${i === step ? styles.stepPillOn : ''}`}
            aria-current={i === step ? 'step' : undefined}
          >
            {`${i + 1}. ${s}`}
          </li>
        ))}
        <li
          className={`${styles.stepPill} ${name === 'Layouts' ? styles.stepPillOn : ''}`}
        >{`${steps.length + 1}. Layouts`}</li>
      </ol>

      {name === 'Describe' ? (
        <>
          <h3 className={styles.h3}>Describe your home</h3>
          <DescribeStep
            brief={brief}
            onBrief={fromDescribe}
            initialText={initialText}
            readBrief={readBrief}
          />
        </>
      ) : null}

      {name === 'Home' ? (
        <>
          <fieldset className={styles.field}>
            <legend className={styles.h3}>Home</legend>
            <div className={styles.chips}>
              {HOME_TYPOLOGY_ORDER.map((k) => (
                <button
                  key={k}
                  type="button"
                  className={`${styles.chip} ${brief.home === k ? styles.chipOn : ''}`}
                  aria-pressed={brief.home === k}
                  aria-describedby={`home-desc-${k}`}
                  onClick={() =>
                    k === 'apartment'
                      ? setBrief(({ floors: _f, stair: _s, kind: _k, ...b }) => ({
                          ...b,
                          home: 'apartment',
                        }))
                      : // DS-051: a villa suggests its usual extras; the person can untick them.
                        setBrief((b) => ({
                          ...b,
                          home: k,
                          extras: [
                            ...b.extras,
                            ...HOME_TYPOLOGIES[k].suggested_extras.filter(
                              (x) => !b.extras.includes(x),
                            ),
                          ].slice(0, 6),
                        }))
                  }
                >
                  {HOME_TYPOLOGIES[k].label}
                </button>
              ))}
            </div>
            <ul className={styles.list} aria-label="Home types">
              {HOME_TYPOLOGY_ORDER.map((k) => (
                <li key={k} id={`home-desc-${k}`} className={styles.caption}>
                  {`${HOME_TYPOLOGIES[k].label}: ${HOME_TYPOLOGIES[k].description}`}
                </li>
              ))}
            </ul>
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
          {isPlottedHome(brief.home) ? (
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
                    ? 'Tatva lays out rooms inside this plot shape. Screening only: confirm with your local authority.'
                    : `${NON_RECTANGLE_ENVELOPE} Or go back to the standard layout engine on the Layouts step.`}
            </p>
          ) : null}
          {sizeError ? (
            <p className={styles.error}>{sizeError}</p>
          ) : (
            <p
              className={styles.caption}
            >{`${lenBoth(toMm(w) || 0)} by ${lenBoth(toMm(d) || 0)}. ${isPlottedHome(brief.home) && !site ? 'Without a plot set up, setbacks are not applied: enter the area you can build on.' : ''}`}</p>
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

      {name === 'Floors' ? (
        <FloorsStep brief={brief} site={site?.site ?? null} onChange={setBrief} />
      ) : null}

      {name === 'Rooms' && multi ? (
        <>
          <FloorRooms brief={brief} onChange={setBrief} />
          {parkingPicker}
        </>
      ) : null}

      {name === 'Rooms' && !multi ? (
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
          <div className={styles.field}>
            <Counter
              label="Attached bathrooms"
              value={attachedShown}
              min={0}
              max={Math.min(4, Math.max(brief.bathrooms, attachedShown))}
              onChange={(v) => set({ attached_baths: v })}
            />
            {attachedIssue ? (
              <p className={styles.error} role="alert">
                {`${attachedIssue}.`}
              </p>
            ) : (
              <p className={styles.caption}>
                {brief.attached_baths === undefined
                  ? 'With two or more bathrooms, the first goes inside the master bedroom and the last is common.'
                  : "Attached bathrooms go inside the master bedroom first, then the elders' bedroom, then the others; the rest are common."}
              </p>
            )}
          </div>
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
          {parkingPicker}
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

      {name === 'People' ? (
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
          {brief.priorities.includes('elders') ? (
            <p className={styles.caption}>
              {`Tatva puts an Elders' bedroom on the ground floor with an attached bathroom, or one next to it a few steps from its door.`}
            </p>
          ) : null}
          <p className={styles.caption}>
            Bigger rooms take space from the others; the checks show what that costs.
          </p>
        </fieldset>
      ) : null}

      {name === 'Preferences' ? (
        <>
          <label className={styles.row}>
            <input
              type="checkbox"
              checked={brief.vastu}
              onChange={(e) =>
                // BF-193 requirement 13: the checkbox is "follow" or off, usable without a facing.
                set(
                  e.target.checked
                    ? { vastu: true, vastu_mode: 'follow' }
                    : { vastu: false, vastu_mode: undefined },
                )
              }
            />
            <span>Show Vastu preferences</span>
          </label>
          <p className={styles.caption}>
            {brief.facing
              ? 'Vastu notes are preferences, never building rules, and never stop a plan.'
              : VASTU_WIZARD_NO_DIRECTION}
          </p>
          <p className={styles.caption}>{VASTU_PREFERENCE_NOTE}</p>
          {brief.vastu || !brief.facing ? (
            <fieldset className={styles.field} disabled={!brief.facing}>
              <legend className={styles.h3}>Vastu preferences to show</legend>
              {!brief.facing ? <p className={styles.muted}>{VASTU_WIZARD_NO_DIRECTION}</p> : null}
              {WIZARD_VASTU_PREFERENCES.map((p) => {
                const on = activeVastuPreferences({ ...brief, vastu: true }).some(
                  (a) => a.id === p.id,
                );
                return (
                  <label key={p.id} className={styles.row}>
                    <input
                      type="checkbox"
                      checked={brief.facing ? on : false}
                      aria-describedby={`vastu-src-${p.id}`}
                      onChange={(e) => {
                        const now = activeVastuPreferences({ ...brief, vastu: true }).map(
                          (a) => a.id,
                        );
                        set({
                          vastu_preferences: e.target.checked
                            ? VASTU_PREFERENCES.map((x) => x.id).filter(
                                (id) => id === p.id || now.includes(id),
                              )
                            : now.filter((id) => id !== p.id),
                        });
                      }}
                    />
                    <span>
                      {p.text}
                      <br />
                      <span id={`vastu-src-${p.id}`} className={styles.caption}>
                        {`Source: ${sourceLine({ source_id: p.source_id })}. Preference, not a rule.`}
                      </span>
                    </span>
                  </label>
                );
              })}
            </fieldset>
          ) : null}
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

      {name === 'Review' ? (
        <>
          <table className={styles.table}>
            <tbody>
              <tr>
                <th scope="row">Home</th>
                <td>{`${brief.home === 'apartment' ? 'Apartment' : HOME_TYPOLOGIES[brief.home].label}, ${lenBoth(brief.plot_width_mm)} by ${lenBoth(brief.plot_depth_mm)} (${area(brief.plot_width_mm * brief.plot_depth_mm, 'metric')})`}</td>
                <td>
                  <button
                    type="button"
                    className={styles.btnGhost}
                    onClick={() => setStep(at('Home'))}
                  >
                    Edit
                  </button>
                </td>
              </tr>
              <tr>
                <th scope="row">Entrance faces</th>
                <td>{brief.facing ?? 'Not given'}</td>
                <td />
              </tr>
              {multi ? (
                <tr>
                  <th scope="row">Floors</th>
                  <td>{`${brief.kind === 'duplex' ? 'Duplex' : `G+${brief.floors!.length - 1}`}, stair ${(brief.stair ?? 'internal') === 'internal' ? 'inside' : brief.stair === 'external' ? 'outside' : 'inside or outside'}`}</td>
                  <td>
                    <button
                      type="button"
                      className={styles.btnGhost}
                      onClick={() => setStep(at('Floors'))}
                    >
                      Edit
                    </button>
                  </td>
                </tr>
              ) : null}
              <tr>
                <th scope="row">Rooms</th>
                <td>
                  {multi
                    ? brief
                        .floors!.map(
                          (f, i) =>
                            `${LEVEL_NAMES[i]}: ${f.bedrooms} bedrooms, ${f.bathrooms} bathrooms, ${f.kitchen === 'none' ? 'no kitchen' : `${f.kitchen} kitchen`}${f.extras.length ? `, ${f.extras.join(', ')}` : ''}`,
                        )
                        .join('; ')
                    : `${brief.bedrooms} bedrooms, ${brief.bathrooms} bathrooms${brief.attached_baths !== undefined ? ` (${brief.attached_baths} attached)` : ''}, ${brief.kitchen} kitchen${brief.extras.length ? `, ${brief.extras.join(', ')}` : ''}`}
                  {brief.parking_cars
                    ? `; parking for ${brief.parking_cars} car${brief.parking_cars === 1 ? '' : 's'}`
                    : ''}
                </td>
                <td>
                  <button
                    type="button"
                    className={styles.btnGhost}
                    onClick={() => setStep(at('Rooms'))}
                  >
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
                  <button
                    type="button"
                    className={styles.btnGhost}
                    onClick={() => setStep(at('People'))}
                  >
                    Edit
                  </button>
                </td>
              </tr>
              <tr>
                <th scope="row">Vastu, budget</th>
                <td>{`${brief.vastu ? `Vastu on (${activeVastuPreferences(brief).length} of ${VASTU_PREFERENCES.length} preferences)` : 'Vastu off'}, budget ${brief.budget}`}</td>
                <td>
                  <button
                    type="button"
                    className={styles.btnGhost}
                    onClick={() => setStep(at('Preferences'))}
                  >
                    Edit
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
          {simple ? null : (
            <details>
              <summary className={styles.muted}>About the layout engines</summary>
              {multi ? (
                <p className={styles.caption}>
                  Homes on two or three floors always use the new layout engine: it places one stair
                  that lines up on every floor and stacks bathrooms and kitchens where it can. Rule
                  based, no Tatva AI.
                </p>
              ) : null}
              <p className={styles.caption}>
                {engine === 'v2'
                  ? 'The standard engine searches many layouts by fixed rules, scores each one and says why. It also fills angled and stepped plots. Rule based, no Tatva AI.'
                  : 'The simpler engine slices the home into bands. Rule based, no Tatva AI.'}
              </p>
              <p className={styles.caption}>
                Both engines check every layout the same way before showing it. You can use the
                simpler engine from the Layouts step.
              </p>
            </details>
          )}
          {!precheck.ok ? (
            <p className={styles.error}>{`${precheck.reason} ${precheck.suggestion}`}</p>
          ) : (
            <p className={styles.caption}>
              Tatva makes up to three layouts on this device, from fixed rules. The same brief
              always gives the same layouts. Interior sizes are estimates until you check them.
            </p>
          )}
        </>
      ) : null}

      {name === 'Layouts' ? (
        <>
          <h3 className={styles.h3} ref={layoutsHeading} tabIndex={-1}>
            Your layouts
          </h3>
          {!result && !refused && !failed ? (
            <p className={styles.muted} role="status">
              Tatva is checking layouts for your plot
            </p>
          ) : null}
          {simple ? null : (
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
          )}
          {failed ? (
            <div className={styles.row} role="alert">
              <p className={styles.error}>{GENERATE_FAILED}</p>
              <button type="button" className={styles.btn} onClick={() => generate()}>
                Try again
              </button>
            </div>
          ) : null}
          {refused ? (
            <div className={styles.row}>
              <p className={styles.error}>
                {refused.reason === TOO_LONG
                  ? TOO_LONG
                  : refused.cannot_fit?.relax_suggestions
                        .slice(0, RELAX_SHOWN)
                        .some((r) => r.label === refused.suggestion)
                    ? refused.reason
                    : `${refused.reason} ${refused.suggestion}`.trim()}
              </p>
              {refused.cannot_fit ? <CannotFitBlock cf={refused.cannot_fit} /> : null}
              {multi && refused.reason === TOO_LONG ? (
                <button type="button" className={styles.btn} onClick={() => setStep(at('Floors'))}>
                  Try fewer floors
                </button>
              ) : null}
            </div>
          ) : null}
          {!simple && !multi && (result || refused) ? (
            <p className={styles.row}>
              <button
                type="button"
                className={styles.linkBtn}
                onClick={() => {
                  const next = engine === 'v2' ? 'v1' : 'v2';
                  setEngine(next);
                  generate(next);
                  layoutsHeading.current?.focus();
                }}
              >
                {engine === 'v2'
                  ? 'Use the simpler layout engine'
                  : 'Use the standard layout engine'}
              </button>
            </p>
          ) : null}
          {result && checkedMore ? (
            <p className={styles.notice} role="note">
              {CHECKED_MORE}
            </p>
          ) : null}
          {result && problems.length ? (
            <p className={styles.notice} role="note">
              {result.length < 3
                ? `Fewer than three layouts: ${problems.join(' ')}`
                : problems.join(' ')}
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
                      {isMF(variant) ? (
                        <span className={styles.floorThumbs}>
                          {variant.scene.levels.map((l) => (
                            <span key={l.id} className={styles.floorThumb}>
                              <PlanThumb
                                scene={variant.scene}
                                levelId={l.id}
                                label={`Layout ${variant.key}, ${l.name}: ${variant.title}`}
                              />
                              <span className={styles.caption}>{l.name}</span>
                            </span>
                          ))}
                        </span>
                      ) : (
                        <PlanThumb
                          scene={variant.scene}
                          label={`Layout ${variant.key}: ${variant.title}`}
                        />
                      )}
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
                    {isV2(variant) && variant.scene.site ? (
                      <p className={styles.openSpaceNote}>{coverageLine(variant.scene)}</p>
                    ) : null}
                    {isV2(variant) && !simple ? (
                      <VariantScore variant={variant} vastuAsked={brief.vastu} />
                    ) : null}
                    <WhyButton
                      explain={() =>
                        explainVariant(
                          {
                            key: variant.key,
                            title: variant.title,
                            description: variant.description,
                            reasons: isV2(variant) ? variant.reasons : null,
                            findings,
                          },
                          brief,
                        )
                      }
                      findings={findings}
                      ariaLabel={`Why layout ${variant.key}, ${variant.title}?`}
                    />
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
        {step < at('Review') ? (
          <button
            type="button"
            className={styles.btnPrimary}
            disabled={name === 'Rooms' && (floorIssue !== null || attachedIssue !== null)}
            onClick={() => {
              if (name === 'Home' && !applySize()) return;
              setStep((s) => s + 1);
            }}
          >
            Next
          </button>
        ) : name === 'Review' ? (
          <button
            type="button"
            className={styles.btnPrimary}
            disabled={!precheck.ok}
            onClick={() => {
              setStep(at('Layouts'));
              generate();
            }}
          >
            {engine === 'v2' || multi ? 'Generate layouts' : 'Generate 3 layouts'}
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
