'use client';

import {
  PLAN_DUPLEX_KITCHEN_MESSAGE,
  PLAN_FLOOR_LIMIT_MESSAGE,
  type PlanBrief,
  PlanBrief as PlanBriefSchema,
  type PlanFloorBrief,
  type PlanHomeLayout,
  type PlanSite,
  type PlanStairChoice,
} from '@tatva/contracts';
import { LEVEL_NAMES, resolveSiteRules } from '@tatva/design';
import { useState } from 'react';
import styles from './studio.module.css';

/**
 * DS-021: the brief wizard's Floors step (one floor, G+1, duplex; G+2 behind "More floors"; the
 * stair choice) and the per-floor room picker that replaces the single room picker when the home
 * has two or three floors. Every unavailable choice says why.
 */

export const FLOORS_EXPLAINED: Record<PlanHomeLayout, string> = {
  single: 'One home on one floor.',
  g_plus:
    'A ground floor and one or two floors above, sharing one stair. Each floor can be its own home with its own kitchen.',
  duplex: 'One home over two floors with one kitchen and a stair inside.',
};
export const DUPLEX_NEEDS_ONE_KITCHEN = 'Duplex needs exactly one kitchen.';
export const STAIR_LABEL: Record<PlanStairChoice, string> = {
  internal: 'Inside the home',
  external: 'Outside, with its own door',
  either: 'Either',
};

const EXTRAS: [PlanFloorBrief['extras'][number], string][] = [
  ['pooja', 'Pooja room'],
  ['study', 'Study'],
  ['utility', 'Utility (wash area)'],
  ['store', 'Store'],
  ['balcony', 'Balcony'],
  ['foyer', 'Foyer'],
];

const blankFloor = (kitchen: PlanFloorBrief['kitchen']): PlanFloorBrief => ({
  bedrooms: kitchen === 'none' ? 2 : 1,
  bathrooms: kitchen === 'none' ? 2 : 1,
  kitchen,
  extras: [],
});

/** The floors a layout kind starts with, from the single-floor brief's rooms. */
export function startFloors(
  brief: PlanBrief,
  kind: PlanHomeLayout,
  count: number,
): PlanFloorBrief[] {
  const ground: PlanFloorBrief = {
    bedrooms: brief.bedrooms,
    bathrooms: brief.bathrooms,
    kitchen: brief.kitchen,
    extras: [...brief.extras],
  };
  if (kind === 'single') return [ground];
  if (kind === 'duplex') return [{ ...ground, bedrooms: 1, bathrooms: 1 }, blankFloor('none')];
  return [ground, ...Array.from({ length: count - 1 }, () => blankFloor('none'))];
}

/** The plot's floor limit for the wizard (screening), or null. */
export function plotFloorLimit(site: PlanSite | null): { value: number; source: string } | null {
  if (!site) return null;
  const r = resolveSiteRules(site);
  if (!r.max_floors || r.ambiguities.some((a) => a.parameter === 'max_floors')) return null;
  return { value: r.max_floors.value, source: r.max_floors.source };
}

/** The brief with the PS-1 top-level room fields set from the floors (a summary for names and
 * lists; the generator reads the floors). */
export function withFloorSummary(brief: PlanBrief): PlanBrief {
  const floors = brief.floors;
  if (!floors || floors.length < 2) return brief;
  const beds = floors.reduce((s, f) => s + f.bedrooms, 0);
  const baths = floors.reduce((s, f) => s + f.bathrooms, 0);
  const kitchen = floors.find((f) => f.kitchen !== 'none')?.kitchen;
  return {
    ...brief,
    bedrooms: Math.max(1, Math.min(4, beds)),
    bathrooms: Math.max(1, Math.min(4, baths)),
    kitchen: kitchen === 'open' ? 'open' : 'closed',
    extras: [...new Set(floors.flatMap((f) => f.extras))].slice(0, 6),
  };
}

/** The first plain problem with a multi-floor brief (the contract's own words), or null. */
export function floorsProblem(brief: PlanBrief): string | null {
  if (!brief.floors || brief.floors.length < 2) return null;
  const r = PlanBriefSchema.safeParse(withFloorSummary(brief));
  if (r.success) return null;
  const m = r.error.issues[0]!.message;
  return m === PLAN_DUPLEX_KITCHEN_MESSAGE ? DUPLEX_NEEDS_ONE_KITCHEN : m;
}

export function FloorsStep({
  brief,
  site,
  onChange,
}: {
  brief: PlanBrief;
  site: PlanSite | null;
  onChange: (b: PlanBrief) => void;
}) {
  const floors = brief.floors ?? [];
  const kind: PlanHomeLayout = floors.length >= 2 ? (brief.kind ?? 'g_plus') : 'single';
  const [more, setMore] = useState(floors.length === 3);
  const limit = plotFloorLimit(site);
  const tooMany = (n: number) => limit !== null && n > limit.value;
  const choose = (k: PlanHomeLayout, count: number) => {
    if (k === 'single') {
      const { floors: _f, stair: _s, kind: _k, ...rest } = brief;
      onChange(rest);
      return;
    }
    onChange({
      ...brief,
      kind: k,
      stair: k === 'duplex' ? 'internal' : (brief.stair ?? 'internal'),
      floors: startFloors(brief, k, count),
    });
  };
  const options: { k: PlanHomeLayout; n: number; label: string }[] = [
    { k: 'single', n: 1, label: 'One floor' },
    { k: 'g_plus', n: 2, label: 'G+1 (two floors)' },
    { k: 'duplex', n: 2, label: 'Duplex' },
    ...(more ? [{ k: 'g_plus' as const, n: 3, label: 'G+2 (three floors)' }] : []),
  ];
  return (
    <>
      <fieldset className={styles.field}>
        <legend className={styles.h3}>Floors</legend>
        <div className={styles.chips}>
          {options.map((o) => {
            const on = kind === o.k && (o.k === 'single' || floors.length === o.n);
            return (
              <button
                key={o.label}
                type="button"
                className={`${styles.chip} ${on ? styles.chipOn : ''}`}
                aria-pressed={on}
                disabled={tooMany(o.n)}
                onClick={() => choose(o.k, o.n)}
              >
                {o.label}
              </button>
            );
          })}
          {!more ? (
            <button type="button" className={styles.btnGhost} onClick={() => setMore(true)}>
              More floors
            </button>
          ) : null}
        </div>
        <p className={styles.caption}>{FLOORS_EXPLAINED[kind]}</p>
        {more ? <p className={styles.caption}>{PLAN_FLOOR_LIMIT_MESSAGE}</p> : null}
        {limit ? (
          <p className={styles.notice}>
            {`Your plot's rules allow ${limit.value} floor${limit.value === 1 ? '' : 's'} (screening; ${limit.source}). Screening only: confirm with your local authority.`}
          </p>
        ) : null}
      </fieldset>
      {kind !== 'single' ? (
        <fieldset className={styles.field}>
          <legend className={styles.h3}>Stair</legend>
          <div className={styles.chips} role="group" aria-label="Where the stair goes">
            {(['internal', 'external', 'either'] as PlanStairChoice[]).map((s) => {
              const blocked = kind === 'duplex' && s !== 'internal';
              const on = (brief.stair ?? 'internal') === s;
              return (
                <button
                  key={s}
                  type="button"
                  className={`${styles.chip} ${on ? styles.chipOn : ''}`}
                  aria-pressed={on}
                  disabled={blocked}
                  title={blocked ? 'A duplex has its stair inside the home.' : undefined}
                  onClick={() => onChange({ ...brief, stair: s })}
                >
                  {STAIR_LABEL[s]}
                </button>
              );
            })}
          </div>
          <p className={styles.caption}>
            {kind === 'duplex'
              ? 'A duplex has its stair inside the home.'
              : 'An outside stair has its own door, so the floor above can be reached without passing through the ground floor.'}
          </p>
        </fieldset>
      ) : null}
    </>
  );
}

function Count({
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

/** The per-floor room picker (the existing room controls, once per floor). */
export function FloorRooms({
  brief,
  onChange,
}: {
  brief: PlanBrief;
  onChange: (b: PlanBrief) => void;
}) {
  const floors = brief.floors ?? [];
  const setFloor = (i: number, p: Partial<PlanFloorBrief>) =>
    onChange({ ...brief, floors: floors.map((f, j) => (j === i ? { ...f, ...p } : f)) });
  const problem = floorsProblem(brief);
  return (
    <>
      {floors.map((f, i) => {
        const name = LEVEL_NAMES[i] ?? `Floor ${i + 1}`;
        return (
          <fieldset key={name} className={styles.field}>
            <legend className={styles.h3}>{name}</legend>
            <div className={styles.grid2}>
              <Count
                label={`${name} bedrooms`}
                value={f.bedrooms}
                min={0}
                max={4}
                onChange={(v) => setFloor(i, { bedrooms: v })}
              />
              <Count
                label={`${name} bathrooms`}
                value={f.bathrooms}
                min={0}
                max={4}
                onChange={(v) => setFloor(i, { bathrooms: v })}
              />
            </div>
            <div className={styles.chips} role="group" aria-label={`${name} kitchen`}>
              {(
                [
                  ['closed', 'Closed kitchen'],
                  ['open', 'Open to dining'],
                  ['none', 'No kitchen'],
                ] as [PlanFloorBrief['kitchen'], string][]
              ).map(([k, l]) => (
                <button
                  key={k}
                  type="button"
                  className={`${styles.chip} ${f.kitchen === k ? styles.chipOn : ''}`}
                  aria-pressed={f.kitchen === k}
                  onClick={() =>
                    setFloor(i, k === 'none' ? { kitchen: k } : { kitchen: k, living: undefined })
                  }
                >
                  {l}
                </button>
              ))}
            </div>
            <div className={styles.chips} role="group" aria-label={`${name} also include`}>
              {EXTRAS.map(([k, l]) => (
                <button
                  key={k}
                  type="button"
                  className={`${styles.chip} ${f.extras.includes(k) ? styles.chipOn : ''}`}
                  aria-pressed={f.extras.includes(k)}
                  onClick={() =>
                    setFloor(i, {
                      extras: f.extras.includes(k)
                        ? f.extras.filter((x) => x !== k)
                        : [...f.extras, k],
                    })
                  }
                >
                  {l}
                </button>
              ))}
              {f.kitchen === 'none' ? (
                <button
                  type="button"
                  className={`${styles.chip} ${f.living ? styles.chipOn : ''}`}
                  aria-pressed={f.living === true}
                  onClick={() => setFloor(i, { living: f.living ? undefined : true })}
                >
                  Family lounge
                </button>
              ) : null}
            </div>
            <p className={styles.caption}>
              {f.kitchen === 'none'
                ? 'Without a kitchen this floor holds bedrooms, bathrooms, study and balcony.'
                : 'With a kitchen this floor also has a living room and a dining area.'}
            </p>
          </fieldset>
        );
      })}
      {problem ? <p className={styles.error}>{problem}</p> : null}
    </>
  );
}
