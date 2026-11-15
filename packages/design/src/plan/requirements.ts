import { resolveVastuMode } from './vastu/mode';
import {
  HOME_REQUIREMENTS_SCHEMA,
  HomeRequirements,
  PlanBrief,
  type PlanBriefField,
  type PlanHomeLayout,
  PlanToolCall,
  REQUIREMENT_VALUE_KEYS,
  type RequirementField,
  type RequirementPatch,
  type RequirementSource,
  type RequirementValueKey,
} from '@tatva/contracts';
import { defaultFloorProgramme } from './generate-v2/floors';
import { DEFAULT_BRIEF } from './language';
import { matchCityRuleSet } from './site-rules';

/**
 * BF-030 (D-BF-0300 to D-BF-0309, REVIEW): the two-way mapping between the beginner
 * conversation's `HomeRequirements` and the generator's `PlanBrief`, and the one place a
 * requirement patch is applied. Pure functions; none of them throws.
 *
 * North, units, the plot area and wishes are not in `PlanBrief`; they stay only in
 * `HomeRequirements` until BF-191 (Vastu and north) uses them. BF-044 carries parking and attached
 * baths one to one, and the elder bedroom on the ground floor as the `elders` priority.
 */

/** The "Not known yet" requirements: nothing said, nothing assumed. */
export function emptyRequirements(): HomeRequirements {
  return {
    schema: HOME_REQUIREMENTS_SCHEMA,
    home: null,
    plot: null,
    plot_area: null,
    facing: null,
    north: null,
    floors: null,
    bedrooms: null,
    bathrooms: null,
    attached_baths: null,
    kitchen: null,
    extras: [],
    priorities: [],
    parking_cars: null,
    elder_bedroom_ground: null,
    vastu_mode: 'unknown',
    /** SD-29 recommendation A: feet and inches by default in India (D-BF-0302). */
    units: 'imperial',
    budget: 'unknown',
    wishes: [],
    sources: {},
  };
}

/** The requirement field each brief field fills (`vastu` is held as `vastu_mode`). */
const FIELD_OF_BRIEF: Record<PlanBriefField, RequirementField> = {
  home: 'home',
  plot: 'plot',
  facing: 'facing',
  bedrooms: 'bedrooms',
  bathrooms: 'bathrooms',
  kitchen: 'kitchen',
  extras: 'extras',
  priorities: 'priorities',
  vastu: 'vastu_mode',
  budget: 'budget',
};

/** A usable quote (trimmed, at most 120 characters), or null. */
function quoteOf(words: string | undefined): string | null {
  if (typeof words !== 'string') return null;
  const q = words.trim().slice(0, 120).trim();
  return q.length > 0 ? q : null;
}

export interface RequirementsFromBriefOptions {
  /**
   * What to do with a brief field that has no quote. `assume` (the wizard path and the round
   * trip): copy the brief's value and mark it assumed. `unknown` (the beginner conversation,
   * BF-031): leave it "Not known yet", so `DEFAULT_BRIEF`'s values never pass as answers
   * (D-BF-0307).
   */
  unquoted: 'assume' | 'unknown';
}

/**
 * Requirements from a brief. Fields in `fromWords` are marked `said` with their quote. A value that
 * means "not known" (a null facing, an `unknown` budget) gets no source in either mode.
 */
export function requirementsFromBrief(
  brief: PlanBrief,
  fromWords: Partial<Record<PlanBriefField, string>> = {},
  opts: RequirementsFromBriefOptions = { unquoted: 'assume' },
): HomeRequirements {
  const req = emptyRequirements();
  const sources: HomeRequirements['sources'] = {};
  /** Runs `apply` when the field is quoted or assumed; `apply` says whether a value was set. */
  const take = (field: PlanBriefField, apply: () => boolean) => {
    const quote = quoteOf(fromWords[field]);
    if (quote === null && opts.unquoted === 'unknown') return;
    if (!apply()) return;
    sources[FIELD_OF_BRIEF[field]] =
      quote === null ? { kind: 'assumed', quote: null } : { kind: 'said', quote };
  };

  take('home', () => {
    req.home = brief.home;
    return true;
  });
  take('plot', () => {
    req.plot = { width_mm: brief.plot_width_mm, depth_mm: brief.plot_depth_mm };
    return true;
  });
  take('facing', () => {
    req.facing = brief.facing;
    return brief.facing !== null;
  });
  take('bedrooms', () => {
    req.bedrooms = brief.bedrooms;
    return true;
  });
  take('bathrooms', () => {
    req.bathrooms = brief.bathrooms;
    return true;
  });
  take('kitchen', () => {
    req.kitchen = brief.kitchen;
    return true;
  });
  take('extras', () => {
    req.extras = [...brief.extras];
    return true;
  });
  take('priorities', () => {
    req.priorities = [...brief.priorities];
    return true;
  });
  take('vastu', () => {
    req.vastu_mode = brief.vastu ? (brief.vastu_mode ?? 'follow') : 'off';
    if (brief.vastu_preferences) req.vastu_preferences = [...brief.vastu_preferences];
    return true;
  });
  take('budget', () => {
    req.budget = brief.budget;
    return brief.budget !== 'unknown';
  });

  // BF-044: parking and attached baths are not reader fields either: carried when assuming.
  if (opts.unquoted === 'assume') {
    if (brief.parking_cars !== undefined) {
      req.parking_cars = brief.parking_cars as 0 | 1 | 2;
      sources.parking_cars = { kind: 'assumed', quote: null };
    }
    if (brief.attached_baths !== undefined) {
      req.attached_baths = brief.attached_baths;
      sources.attached_baths = { kind: 'assumed', quote: null };
    }
  }
  // Floors are not a brief reader field: carried when assuming, "Not known yet" otherwise.
  if (opts.unquoted === 'assume') {
    const count = (brief.floors?.length ?? 1) as 1 | 2 | 3;
    req.floors = { count, layout: brief.kind ?? null };
    if (brief.floors)
      req.floor_programme = brief.floors.map((f) => ({ ...f, extras: [...f.extras] }));
    if (brief.stair) req.stair = brief.stair;
    sources.floors = { kind: 'assumed', quote: null };
  }
  req.sources = sources;
  return req;
}

export type BriefFromRequirementsResult =
  | { ok: true; brief: PlanBrief; assumed: RequirementField[] }
  | { ok: false; needs: RequirementField[] };

/** The requirement field a `PlanBrief` issue path points at. */
function fieldOfBriefPath(key: unknown): RequirementField {
  if (key === 'plot_width_mm' || key === 'plot_depth_mm') return 'plot';
  if (key === 'vastu' || key === 'vastu_preferences') return 'vastu_mode';
  if (key === 'floors' || key === 'stair' || key === 'kind' || key === undefined) return 'floors';
  return key as RequirementField;
}

/**
 * A brief for the generator from the requirements. The plot is required and never taken from
 * `base`; other missing values are filled from `base` and listed in `assumed` (the fields this call
 * filled, not the fields already marked assumed in `sources`). Facing stays null when unknown.
 * Two or three floors without a programme use the wizard's default split
 * (`defaultFloorProgramme`), marked assumed. Never throws.
 */
export function briefFromRequirements(
  req: HomeRequirements,
  base: PlanBrief = DEFAULT_BRIEF,
): BriefFromRequirementsResult {
  if (!req.plot) return { ok: false, needs: ['plot'] };
  const assumed = new Set<RequirementField>();
  const pick = <T>(value: T | null, field: RequirementField, fallback: T): T => {
    if (value !== null) return value;
    assumed.add(field);
    return fallback;
  };
  const brief: PlanBrief = {
    home: pick(req.home, 'home', base.home),
    plot_width_mm: req.plot.width_mm,
    plot_depth_mm: req.plot.depth_mm,
    facing: req.facing,
    bedrooms: pick(req.bedrooms, 'bedrooms', base.bedrooms),
    bathrooms: pick(req.bathrooms, 'bathrooms', base.bathrooms),
    kitchen: pick(req.kitchen, 'kitchen', base.kitchen),
    extras: [...req.extras],
    priorities: [...req.priorities],
    // BF-192: a skipped question follows SD-26's fallback (`VASTU_MODE_WHEN_SKIPPED`, off).
    vastu: resolveVastuMode(req.vastu_mode) !== 'off',
    budget: req.budget,
  };
  if (resolveVastuMode(req.vastu_mode) === 'practical') brief.vastu_mode = 'practical';
  if (req.vastu_preferences) brief.vastu_preferences = [...req.vastu_preferences];
  // BF-044: parking and attached baths one to one; the elder bedroom downstairs is `elders`.
  if (req.parking_cars !== null) brief.parking_cars = req.parking_cars;
  if (req.attached_baths !== null) brief.attached_baths = req.attached_baths;
  if (req.elder_bedroom_ground === true && !brief.priorities.includes('elders'))
    brief.priorities = [...brief.priorities, 'elders'].slice(0, 6) as PlanBrief['priorities'];

  const count = req.floors?.count ?? 1;
  const layout: PlanHomeLayout | null = req.floors?.layout ?? null;
  if (!req.floors) assumed.add('floors');
  if (req.floor_programme) {
    brief.floors = req.floor_programme.map((f) => ({ ...f, extras: [...f.extras] }));
  } else if (count >= 2) {
    // The wizard's choice of a layout (FloorsStep `choose`): kind, stair, then the default split.
    const kind = layout ?? 'g_plus';
    brief.kind = kind;
    brief.stair = kind === 'duplex' ? 'internal' : (req.stair ?? 'internal');
    brief.floors = defaultFloorProgramme(brief, kind, count);
    assumed.add('floors');
  }
  if (layout !== null && brief.kind === undefined) brief.kind = layout;
  if (req.stair && brief.stair === undefined) brief.stair = req.stair;

  if (brief.floors && brief.floors.length !== count) return { ok: false, needs: ['floors'] };
  const parsed = PlanBrief.safeParse(brief);
  if (!parsed.success) {
    const needs = new Set(parsed.error.issues.map((i) => fieldOfBriefPath(i.path[0])));
    return { ok: false, needs: [...needs] };
  }
  return { ok: true, brief, assumed: [...assumed] };
}

/** The requirement field (source key) each patch value belongs to. */
const FIELD_OF_VALUE: Record<RequirementValueKey, RequirementField> = {
  home: 'home',
  plot: 'plot',
  plot_area: 'plot_area',
  facing: 'facing',
  north: 'north',
  floors: 'floors',
  floor_programme: 'floors',
  stair: 'floors',
  bedrooms: 'bedrooms',
  bathrooms: 'bathrooms',
  attached_baths: 'attached_baths',
  kitchen: 'kitchen',
  extras: 'extras',
  priorities: 'priorities',
  parking_cars: 'parking_cars',
  elder_bedroom_ground: 'elder_bedroom_ground',
  vastu_mode: 'vastu_mode',
  vastu_preferences: 'vastu_mode',
  units: 'units',
  budget: 'budget',
  wishes: 'wishes',
  city: 'city',
};

/** True when a field's value means "Not known yet" (it then carries no source). */
function isNotKnown(r: HomeRequirements, field: RequirementField): boolean {
  if (field === 'vastu_mode') return r.vastu_mode === 'unknown';
  if (field === 'budget') return r.budget === 'unknown';
  const v = (r as Record<string, unknown>)[field];
  return v === null || v === undefined;
}

export interface ApplyRequirementPatchResult {
  requirements: HomeRequirements;
  /** Fields left unchanged: no quote, or the value would break `HomeRequirements`. */
  dropped: RequirementField[];
}

/**
 * New requirements with the patch applied and `sources` updated (`said` or `answered`, with the
 * quote). Each field needs its quote in `patch.quotes` (`vastu` counts for `vastu_mode`). Fields
 * are applied one at a time in schema order (so a bedroom count lands before the attached baths
 * it limits); a field whose result fails `HomeRequirements` is left unchanged and listed in
 * `dropped`. A new floor count that disagrees with the carried floor programme clears that
 * programme. A value set to "Not known yet" removes its source. Never throws.
 */
export function applyRequirementPatch(
  req: HomeRequirements,
  patch: RequirementPatch,
  kind: 'said' | 'answered',
): ApplyRequirementPatchResult {
  let current: HomeRequirements = req;
  const dropped: RequirementField[] = [];
  const quotes = Array.isArray(patch.quotes) ? patch.quotes : [];
  const quoteFor = (field: RequirementField) =>
    quoteOf(
      quotes.find((q) => q.field === field || (field === 'vastu_mode' && q.field === 'vastu'))
        ?.quote,
    );

  const groups = new Map<RequirementField, RequirementValueKey[]>();
  for (const key of REQUIREMENT_VALUE_KEYS) {
    if (!(key in patch) || patch[key] === undefined) continue;
    const field = FIELD_OF_VALUE[key];
    groups.set(field, [...(groups.get(field) ?? []), key]);
  }

  for (const [field, keys] of groups) {
    const quote = quoteFor(field);
    if (quote === null) {
      dropped.push(field);
      continue;
    }
    const next: Record<string, unknown> = { ...current };
    for (const key of keys) next[key] = structuredClone(patch[key]);
    if (
      keys.includes('floors') &&
      !keys.includes('floor_programme') &&
      current.floor_programme &&
      current.floor_programme.length !== (next.floors as HomeRequirements['floors'])?.count
    ) {
      delete next.floor_programme;
    }
    // BF-121 (D-BF-1211): the engine alone sets the matched city rule set, by the alias table.
    if (field === 'city') {
      const city = next.city as string | null | undefined;
      if (city === null || city === undefined) delete next.city_rule_set_id;
      else next.city_rule_set_id = matchCityRuleSet(city)?.id ?? null;
    }
    const candidate = next as HomeRequirements;
    const sources = { ...current.sources };
    if (isNotKnown(candidate, field)) delete sources[field];
    else sources[field] = { kind, quote } satisfies RequirementSource;
    candidate.sources = sources;
    if (HomeRequirements.safeParse(candidate).success) current = candidate;
    else dropped.push(field);
  }
  return { requirements: current, dropped };
}

export interface ApplySetRequirementResult extends ApplyRequirementPatchResult {
  /** False when the call is not a valid `set_requirement` call (requirements unchanged). */
  valid: boolean;
}

/**
 * BF-032 (D-BF-0324, REVIEW): the `set_requirement` command, the one way the understanding card's
 * edits (and a later `commands` result carrying `set_requirement`, BF-072) change the
 * requirements. The call is checked against the contract (`PlanToolCall`); its patch is applied
 * with `applyRequirementPatch(req, patch, 'said')`, so every edited field becomes "You said" with
 * the edited label as its quote (D-BF-0321). A field whose value would break `HomeRequirements`
 * is left unchanged and listed in `dropped`. An invalid call changes nothing and lists the fields
 * it named. It never touches a plan. Pure; never throws.
 */
export function applySetRequirement(
  req: HomeRequirements,
  call: unknown,
): ApplySetRequirementResult {
  const parsed = PlanToolCall.safeParse(call);
  if (!parsed.success || parsed.data.name !== 'set_requirement') {
    const patch = (call as { args?: { patch?: unknown } } | null)?.args?.patch;
    const named =
      patch && typeof patch === 'object'
        ? [
            ...new Set(
              Object.keys(patch)
                .filter((k): k is RequirementValueKey =>
                  (REQUIREMENT_VALUE_KEYS as string[]).includes(k),
                )
                .map((k) => FIELD_OF_VALUE[k]),
            ),
          ]
        : [];
    return { requirements: req, dropped: named, valid: false };
  }
  const r = applyRequirementPatch(req, parsed.data.args.patch, 'said');
  return { ...r, valid: true };
}
