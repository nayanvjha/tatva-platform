'use client';

import {
  type HomeRequirements,
  type PlanExtra,
  type PlanToolCall,
  type RequirementField,
  type RequirementPatch,
  RequirementPlot,
  RequirementWish,
} from '@tatva/contracts';
import { type KeyboardEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { parseTypedLength } from '../format';
import { roomSize } from '../units-display';
import { CONV_COPY as C, fill } from './copy';
import styles from './conversation.module.css';

/**
 * BF-032 (D-BF-0321, D-BF-0323, REVIEW): the inline editor for one line of the understanding card.
 * Saving builds one `set_requirement` call (`08` section 3): the new value and a short label of
 * it as the quote ("30 ft x 50 ft"), which the engine applies as "You said"
 * (`applySetRequirement`). Typed sizes are parsed (`parseTypedLength`), bounded by the contract's
 * plot limits and never evaluated; wishes are kept as plain text.
 */
export type SetRequirementCall = Extract<PlanToolCall, { name: 'set_requirement' }>;

const MM_PER_FT = 304.8;
/** The plot limits in millimetres, read from the contract (`PlanBrief`'s 3,000 to 60,000 mm). */
const PLOT_MIN_MM = RequirementPlot.shape.width_mm.minValue ?? 3_000;
const PLOT_MAX_MM = RequirementPlot.shape.width_mm.maxValue ?? 60_000;
const WISHES_MAX = 10;
const QUOTE_MAX = 120;

type Units = 'imperial' | 'metric';
const unitsOf = (req: HomeRequirements): Units => (req.units === 'metric' ? 'metric' : 'imperial');

/** The plot limits in the person's units, rounded inwards to whole feet or metres (D-BF-0323). */
export function plotBounds(units: Units): { min: number; max: number } {
  const per = units === 'metric' ? 1_000 : MM_PER_FT;
  return { min: Math.ceil(PLOT_MIN_MM / per), max: Math.floor(PLOT_MAX_MM / per) };
}

/** "Please give a size between 10 ft and 196 ft." (numbers worked out from the limits). */
export function plotError(units: Units): string {
  const { min, max } = plotBounds(units);
  return fill(
    C[units === 'metric' ? 'understanding.plot_error_m' : 'understanding.plot_error_ft'],
    {
      min: String(min),
      max: String(max),
    },
  );
}

/** One typed side in millimetres, or null. A bare number is feet (imperial) or metres (metric). */
export function readSide(text: string, units: Units): number | null {
  const t = text.trim().slice(0, 40);
  if (!t) return null;
  const bare = /^\d+(?:\.\d+)?$/.test(t.replace(/,/g, ''));
  const mm =
    units === 'metric' && bare ? parseTypedLength(`${t} m`, units) : parseTypedLength(t, units);
  if (mm === null || !Number.isFinite(mm)) return null;
  const r = Math.round(mm);
  return r >= PLOT_MIN_MM && r <= PLOT_MAX_MM ? r : null;
}

/** A side as the editor first shows it: whole feet or metres with at most one decimal. */
function sideText(mm: number, units: Units): string {
  const v = mm / (units === 'metric' ? 1_000 : MM_PER_FT);
  return String(Math.round(v * 10) / 10);
}

const cut = (s: string) => (s.length > QUOTE_MAX ? s.slice(0, QUOTE_MAX).trim() : s);

/** The `set_requirement` call for new values, with one quote per field. */
export function setRequirementCall(
  values: Omit<RequirementPatch, 'quotes'>,
  quotes: Partial<Record<RequirementField, string>>,
): SetRequirementCall {
  return {
    name: 'set_requirement',
    args: {
      patch: {
        ...values,
        quotes: Object.entries(quotes).map(([field, quote]) => ({
          field: field as RequirementField,
          quote: cut(quote),
        })),
      },
    },
  };
}

const EXTRAS: [PlanExtra, string][] = [
  ['pooja', C['edit.extra_pooja']],
  ['study', C['edit.extra_study']],
  ['utility', C['edit.extra_utility']],
  ['store', C['edit.extra_store']],
  ['balcony', C['edit.extra_balcony']],
  ['foyer', C['edit.extra_foyer']],
];

type Choice<T> = { value: T; label: string };

const FLOOR_CHOICES: Choice<1 | 2 | 3>[] = [
  { value: 1, label: C['edit.floors_1'] },
  { value: 2, label: C['edit.floors_2'] },
  { value: 3, label: C['edit.floors_3'] },
];
const FLOOR_QUOTES: Record<1 | 2 | 3, string> = {
  1: C['question.floors.option_1'],
  2: C['question.floors.option_2'],
  3: C['question.floors.option_3'],
};
const KITCHEN_CHOICES: Choice<'open' | 'closed'>[] = [
  { value: 'open', label: C['edit.kitchen_open'] },
  { value: 'closed', label: C['edit.kitchen_closed'] },
];
const PARKING_CHOICES: Choice<0 | 1 | 2>[] = [
  { value: 0, label: C['edit.parking_0'] },
  { value: 1, label: C['edit.parking_1'] },
  { value: 2, label: C['edit.parking_2'] },
];
const YES_NO: Choice<boolean>[] = [
  { value: true, label: C['edit.yes'] },
  { value: false, label: C['edit.no'] },
];
const FACING_CHOICES: Choice<HomeRequirements['facing']>[] = [
  { value: 'north', label: C['edit.north'] },
  { value: 'east', label: C['edit.east'] },
  { value: 'south', label: C['edit.south'] },
  { value: 'west', label: C['edit.west'] },
  { value: null, label: C['edit.not_sure'] },
];
const VASTU_CHOICES: Choice<'follow' | 'practical' | 'off'>[] = [
  { value: 'follow', label: C['vastu.answer_follow'] },
  { value: 'practical', label: C['vastu.answer_practical'] },
  { value: 'off', label: C['vastu.answer_no'] },
];
const BUDGET_CHOICES: Choice<HomeRequirements['budget']>[] = [
  { value: 'essential', label: C['edit.budget_essential'] },
  { value: 'comfort', label: C['edit.budget_comfort'] },
  { value: 'premium', label: C['edit.budget_premium'] },
  { value: 'luxury', label: C['edit.budget_luxury'] },
  { value: 'unknown', label: C['edit.not_sure'] },
];
const UNIT_CHOICES: Choice<'imperial' | 'metric'>[] = [
  { value: 'imperial', label: C['edit.units_imperial'] },
  { value: 'metric', label: C['edit.units_metric'] },
];

const countWord = (n: number, one: string, many: string) =>
  n === 1 ? one : fill(many, { n: String(n) });

/** What an editor's Save gives back: the call, or an error to show by the field. */
export type EditorResult = { ok: true; call: SetRequirementCall } | { ok: false; error: string };

/**
 * One line's editor, inline in the card. Save submits; Cancel or Escape closes without saving.
 * Focus starts on the first control. `error` is the card's error for this line (a change the
 * engine dropped); `onSave` returns it or null.
 */
export function LineEditor({
  field,
  requirements: req,
  name,
  onSave,
  onCancel,
}: {
  field: RequirementField;
  requirements: HomeRequirements;
  /** The line's name ("plot size"), for the group's accessible name. */
  name: string;
  /** Applies the call; returns an error to show, or null when saved. */
  onSave: (call: SetRequirementCall) => string | null;
  onCancel: () => void;
}) {
  const id = useId();
  const units = unitsOf(req);
  const formRef = useRef<HTMLFormElement>(null);
  const [error, setError] = useState<string | null>(null);
  // Every field's draft value; only the one for `field` is used.
  const [w, setW] = useState(req.plot ? sideText(req.plot.width_mm, units) : '');
  const [d, setD] = useState(req.plot ? sideText(req.plot.depth_mm, units) : '');
  const [floors, setFloors] = useState<1 | 2 | 3>(req.floors?.count ?? 1);
  const [beds, setBeds] = useState(req.bedrooms ?? 2);
  const [baths, setBaths] = useState(req.bathrooms ?? req.bedrooms ?? 2);
  const [attached, setAttached] = useState<number | null>(req.attached_baths);
  const [kitchen, setKitchen] = useState<'open' | 'closed'>(req.kitchen ?? 'closed');
  const [parking, setParking] = useState<0 | 1 | 2>(req.parking_cars ?? 0);
  const [elders, setElders] = useState<boolean>(req.elder_bedroom_ground ?? false);
  const [facing, setFacing] = useState<HomeRequirements['facing']>(req.facing);
  const [vastu, setVastu] = useState<'follow' | 'practical' | 'off'>(
    req.vastu_mode === 'unknown' ? 'practical' : req.vastu_mode,
  );
  const [budget, setBudget] = useState<HomeRequirements['budget']>(req.budget);
  const [unitsDraft, setUnitsDraft] = useState<'imperial' | 'metric'>(units);
  const [extras, setExtras] = useState<PlanExtra[]>([...req.extras]);
  const [wishes, setWishes] = useState<string[]>([...req.wishes]);
  const [wish, setWish] = useState('');

  useEffect(() => {
    formRef.current?.querySelector<HTMLElement>('input, button')?.focus();
  }, []);

  const build = (): EditorResult => {
    switch (field) {
      case 'plot': {
        const wm = readSide(w, units);
        const dm = readSide(d, units);
        if (wm === null || dm === null) return { ok: false, error: plotError(units) };
        return {
          ok: true,
          call: setRequirementCall(
            { plot: { width_mm: wm, depth_mm: dm } },
            { plot: roomSize(wm, dm, units) },
          ),
        };
      }
      case 'floors': {
        const was = req.floors;
        const layout =
          floors === 1 ? 'single' : floors === 2 && was?.layout === 'duplex' ? 'duplex' : 'g_plus';
        return {
          ok: true,
          call: setRequirementCall(
            { floors: { count: floors, layout } },
            { floors: FLOOR_QUOTES[floors] },
          ),
        };
      }
      case 'bedrooms':
        return {
          ok: true,
          call: setRequirementCall(
            { bedrooms: beds },
            { bedrooms: countWord(beds, C['value.bedroom_one'], C['value.bedrooms']) },
          ),
        };
      case 'bathrooms': {
        const values: Omit<RequirementPatch, 'quotes'> = { bathrooms: baths };
        const quotes: Partial<Record<RequirementField, string>> = {
          bathrooms: countWord(baths, C['edit.bathroom_quote'], C['edit.bathrooms_quote']),
        };
        if (attached !== null) {
          values.attached_baths = attached;
          quotes.attached_baths = fill(C['edit.attached_quote'], { n: String(attached) });
        }
        return { ok: true, call: setRequirementCall(values, quotes) };
      }
      case 'kitchen':
        return pick({ kitchen }, KITCHEN_CHOICES, kitchen);
      case 'parking_cars':
        return pick({ parking_cars: parking }, PARKING_CHOICES, parking);
      case 'elder_bedroom_ground':
        return pick({ elder_bedroom_ground: elders }, YES_NO, elders);
      case 'facing':
        return pick({ facing }, FACING_CHOICES, facing);
      case 'vastu_mode':
        return pick({ vastu_mode: vastu }, VASTU_CHOICES, vastu);
      case 'budget':
        return pick({ budget }, BUDGET_CHOICES, budget);
      case 'units':
        return pick({ units: unitsDraft }, UNIT_CHOICES, unitsDraft);
      case 'extras': {
        const labels = EXTRAS.filter(([k]) => extras.includes(k)).map(([, l]) => l);
        return {
          ok: true,
          call: setRequirementCall(
            { extras: EXTRAS.map(([k]) => k).filter((k) => extras.includes(k)) },
            { extras: labels.length ? labels.join(', ') : C['edit.no_extras'] },
          ),
        };
      }
      case 'wishes': {
        const list = [...wishes];
        const pendingWish = wish.trim();
        if (pendingWish) {
          if (!RequirementWish.safeParse(pendingWish).success)
            return { ok: false, error: C['edit.wish_error'] };
          if (list.length >= WISHES_MAX) return { ok: false, error: C['edit.wishes_full'] };
          list.push(pendingWish);
        }
        return {
          ok: true,
          call: setRequirementCall(
            { wishes: list },
            { wishes: list.length ? list.join('; ') : C['edit.no_wishes'] },
          ),
        };
      }
      default:
        return { ok: false, error: C['understanding.edit_invalid'] };
    }

    function pick<T>(
      values: Omit<RequirementPatch, 'quotes'>,
      choices: Choice<T>[],
      value: T,
    ): EditorResult {
      const label = choices.find((c) => c.value === value)?.label ?? String(value);
      return { ok: true, call: setRequirementCall(values, { [field]: label }) };
    }
  };

  const save = () => {
    const r = build();
    if (!r.ok) {
      setError(r.error);
      return;
    }
    const failed = onSave(r.call);
    if (failed) setError(failed);
  };

  const errorId = `${id}-error`;
  const invalid = error !== null;
  const described = invalid ? errorId : undefined;

  const radios = <T,>(choices: Choice<T>[], value: T, set: (v: T) => void) => (
    <div className={styles.eopts}>
      {choices.map((c, i) => (
        <label key={i} className={styles.eopt}>
          <input
            type="radio"
            name={`${id}-choice`}
            checked={c.value === value}
            onChange={() => set(c.value)}
            aria-describedby={described}
          />
          <span>{c.label}</span>
        </label>
      ))}
    </div>
  );

  const stepper = (
    label: string,
    value: number,
    min: number,
    max: number,
    set: (v: number) => void,
  ) => (
    <div className={styles.estep}>
      <span id={`${id}-${label}`}>{label}</span>
      <button
        type="button"
        className={styles.btn}
        aria-label={fill(C['edit.fewer'], { what: label.toLowerCase() })}
        disabled={value <= min}
        onClick={() => set(value - 1)}
      >
        −
      </button>
      <output aria-labelledby={`${id}-${label}`} aria-live="polite">
        {value}
      </output>
      <button
        type="button"
        className={styles.btn}
        aria-label={fill(C['edit.more'], { what: label.toLowerCase() })}
        disabled={value >= max}
        onClick={() => set(value + 1)}
      >
        +
      </button>
    </div>
  );

  const attachedMax = Math.min(baths, req.bedrooms ?? 4);

  let controls: ReactNode = null;
  switch (field) {
    case 'plot':
      controls = (
        <>
          <p className={styles.ehint} id={`${id}-hint`}>
            {C['understanding.edit_hint']}
          </p>
          <div className={styles.eplot}>
            {(
              [
                [C['edit.width'], w, setW],
                [C['edit.depth'], d, setD],
              ] as const
            ).map(([label, value, set]) => (
              <label key={label} className={styles.elabel}>
                <span>{`${label} (${units === 'metric' ? 'm' : 'ft'})`}</span>
                <input
                  className={styles.field}
                  inputMode="decimal"
                  autoComplete="off"
                  maxLength={40}
                  value={value}
                  aria-invalid={invalid || undefined}
                  aria-describedby={[`${id}-hint`, described].filter(Boolean).join(' ')}
                  onChange={(e) => set(e.target.value)}
                />
              </label>
            ))}
          </div>
        </>
      );
      break;
    case 'floors':
      controls = radios(FLOOR_CHOICES, floors, setFloors);
      break;
    case 'bedrooms':
      controls = stepper(C['edit.bedrooms'], beds, 1, 4, setBeds);
      break;
    case 'bathrooms':
      controls = (
        <>
          {stepper(C['edit.bathrooms'], baths, 1, 4, (v) => {
            setBaths(v);
            if (attached !== null && attached > v) setAttached(v);
          })}
          {stepper(C['edit.attached'], attached ?? 0, 0, attachedMax, setAttached)}
        </>
      );
      break;
    case 'kitchen':
      controls = radios(KITCHEN_CHOICES, kitchen, setKitchen);
      break;
    case 'parking_cars':
      controls = radios(PARKING_CHOICES, parking, setParking);
      break;
    case 'elder_bedroom_ground':
      controls = radios(YES_NO, elders, setElders);
      break;
    case 'facing':
      controls = radios(FACING_CHOICES, facing, setFacing);
      break;
    case 'vastu_mode':
      controls = radios(VASTU_CHOICES, vastu, setVastu);
      break;
    case 'budget':
      controls = radios(BUDGET_CHOICES, budget, setBudget);
      break;
    case 'units':
      controls = radios(UNIT_CHOICES, unitsDraft, setUnitsDraft);
      break;
    case 'extras':
      controls = (
        <div className={styles.eopts}>
          {EXTRAS.map(([k, label]) => (
            <label key={k} className={styles.eopt}>
              <input
                type="checkbox"
                checked={extras.includes(k)}
                onChange={() =>
                  setExtras((x) => (x.includes(k) ? x.filter((v) => v !== k) : [...x, k]))
                }
              />
              <span>{label}</span>
            </label>
          ))}
        </div>
      );
      break;
    case 'wishes':
      controls = (
        <>
          {wishes.length ? (
            <ul className={styles.ewishes}>
              {wishes.map((x, i) => (
                <li key={`${i}-${x}`}>
                  <span>{x}</span>
                  <button
                    type="button"
                    className={`${styles.btn} ${styles.btnGhost}`}
                    aria-label={fill(C['edit.wish_remove'], { wish: x })}
                    onClick={() => setWishes((list) => list.filter((_, j) => j !== i))}
                  >
                    ×
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          <label className={styles.elabel}>
            <span>{C['edit.wish_label']}</span>
            <input
              className={styles.field}
              autoComplete="off"
              maxLength={200}
              value={wish}
              aria-invalid={invalid || undefined}
              aria-describedby={described}
              onChange={(e) => setWish(e.target.value)}
            />
          </label>
          <div>
            <button
              type="button"
              className={styles.btn}
              disabled={!wish.trim() || wishes.length >= WISHES_MAX}
              onClick={() => {
                const t = wish.trim();
                if (!RequirementWish.safeParse(t).success) {
                  setError(C['edit.wish_error']);
                  return;
                }
                setError(null);
                setWishes((list) => [...list, t]);
                setWish('');
              }}
            >
              {C['edit.wish_add']}
            </button>
          </div>
        </>
      );
      break;
  }

  return (
    <form
      ref={formRef}
      className={styles.eform}
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
      onKeyDown={(e: KeyboardEvent) => {
        if (e.key !== 'Escape') return;
        e.stopPropagation();
        onCancel();
      }}
    >
      <fieldset className={styles.efieldset}>
        <legend className={styles.elegend}>
          {fill(C['understanding.edit_aria'], { field: name })}
        </legend>
        {controls}
      </fieldset>
      {error ? (
        <p id={errorId} className={styles.qerror} role="alert">
          {error}
        </p>
      ) : null}
      <div className={styles.row}>
        <button type="submit" className={`${styles.btn} ${styles.btnPrimary}`}>
          {C['common.save']}
        </button>
        <button type="button" className={`${styles.btn} ${styles.btnGhost}`} onClick={onCancel}>
          {C['common.cancel']}
        </button>
      </div>
    </form>
  );
}
