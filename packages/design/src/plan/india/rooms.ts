import type { HomeKind, PlanScene, RoomType } from '@tatva/contracts';
import { ROOM_MINIMUMS, type RoomMinimumRule } from '../../rules';
import { PARKING_BAY, PARKING_BAY_BASIS, PARKING_ROOM_NAME } from './parking';
import { basisLabel, type FigureBasis, sourceLine, TATVA_ASSUMPTION } from './sources';

/**
 * India room table for the plan generator and checks (spec §10; moved here from `india.ts` by
 * DS-051 sub-task 3, values unchanged). Minimum areas and widths for habitable rooms, kitchens and
 * bathrooms are the verified Haryana Building Code 2017 values already in `ROOM_MINIMUMS`
 * (RM-01, RM-02, RM-04). Every TARGET size, and the minimums for rooms HBC does not list (pooja,
 * store, utility, balcony, foyer, passage), are Tatva ASSUMPTIONS used only to size generated
 * rooms; they never pass or fail anything on their own. Each row names its source (`min_source`,
 * `target_source`); the review of every row is in research/DS-051-indian-home-data.md.
 */

export type PlanRoomKey =
  | 'living'
  | 'dining'
  | 'kitchen'
  | 'master_bedroom'
  | 'bedroom'
  | 'kids_bedroom'
  | 'bath_attached'
  | 'bath_common'
  | 'pooja'
  | 'study'
  | 'utility'
  | 'store'
  | 'balcony'
  | 'foyer'
  | 'passage'
  /** BF-044: the car porch on the road side (not inside the home). */
  | 'parking';

export interface RoomSpec {
  key: PlanRoomKey;
  type: RoomType;
  name: string;
  target_area_mm2: number;
  min_area_mm2: number;
  min_width_mm: number;
  /** Where the minimum came from. */
  min_basis: 'regulation' | 'assumption';
  habitable: boolean;
  /** DS-051: the source of the minimum (a registered source with its clause, or a labelled
   * Tatva assumption). */
  min_source: FigureBasis;
  /** DS-051: the source of the target size (every target is a Tatva assumption today). */
  target_source: FigureBasis;
}

const SRC = 'Tatva assumption (spec 03 §10), not a code value';
const TARGET_REASON =
  'a working target size from spec 03 §10 used only to size generated rooms; no published Indian source gives target sizes';
const MIN_REASON =
  'HBC 2017 Table 7.4(1) lists no minimum for this room; a working floor from spec 03 §10 so generated rooms stay usable';

const hbc = (type: RoomType) => ROOM_MINIMUMS[type];

function spec(
  key: PlanRoomKey,
  type: RoomType,
  name: string,
  target_m2: number,
  fallbackMin: [number, number],
  habitable: boolean,
): RoomSpec {
  const rule = hbc(type);
  return {
    key,
    type,
    name,
    target_area_mm2: Math.round(target_m2 * 1_000_000),
    min_area_mm2: rule ? rule.min_area_mm2 : Math.round(fallbackMin[0] * 1_000_000),
    min_width_mm: rule ? rule.min_width_mm : fallbackMin[1],
    min_basis: rule ? 'regulation' : 'assumption',
    habitable,
    min_source: rule
      ? { source_id: 'hbc-2017', clause: `Table 7.4(1), ${rule.id}` }
      : { source_id: TATVA_ASSUMPTION, reason: MIN_REASON },
    target_source: { source_id: TATVA_ASSUMPTION, reason: TARGET_REASON },
  };
}

export const ROOM_TABLE: Record<PlanRoomKey, RoomSpec> = {
  living: spec('living', 'living', 'Living room', 17, [9.5, 2400], true),
  dining: spec('dining', 'dining', 'Dining', 10, [9.5, 2400], true),
  kitchen: spec('kitchen', 'kitchen', 'Kitchen', 7.5, [5.5, 1800], false),
  master_bedroom: spec('master_bedroom', 'master_bedroom', 'Master bedroom', 14, [9.5, 2400], true),
  bedroom: spec('bedroom', 'bedroom', 'Bedroom', 11.5, [9.5, 2400], true),
  kids_bedroom: spec('kids_bedroom', 'kids_bedroom', "Children's bedroom", 10.5, [9.5, 2400], true),
  bath_attached: spec('bath_attached', 'bathroom', 'Bathroom', 3.8, [1.8, 1200], false),
  bath_common: spec('bath_common', 'bathroom', 'Common bathroom', 3.4, [1.8, 1200], false),
  pooja: spec('pooja', 'pooja', 'Pooja', 2.4, [1.2, 1000], false),
  study: spec('study', 'study', 'Study', 9.5, [9.5, 2400], true),
  utility: spec('utility', 'utility', 'Utility', 3.2, [1.8, 1200], false),
  store: spec('store', 'other', 'Store', 2.6, [1.5, 1000], false),
  balcony: spec('balcony', 'balcony', 'Balcony', 4.5, [2.5, 1200], false),
  foyer: spec('foyer', 'foyer', 'Foyer', 4, [2.5, 1500], false),
  passage: spec('passage', 'other', 'Passage', 0, [0, 1000], false),
  // BF-044: one car bay (HBC 2017 garage minimum, borrowed for an open porch: a labelled
  // assumption); the target equals the minimum. Two cars widen it in the generator.
  parking: {
    key: 'parking',
    type: 'other',
    name: PARKING_ROOM_NAME,
    target_area_mm2: PARKING_BAY.width_mm * PARKING_BAY.depth_mm,
    min_area_mm2: PARKING_BAY.width_mm * PARKING_BAY.depth_mm,
    min_width_mm: PARKING_BAY.width_mm,
    min_basis: 'regulation',
    habitable: false,
    min_source: PARKING_BAY_BASIS[0]!,
    target_source: PARKING_BAY_BASIS[1]!,
  },
};

export const ROOM_TABLE_SOURCE = SRC;

// ---------------------------------------------------------------------------------------------
// City overrides (DS-051 sub-task 3 and 10)

/** One city's regulation minimum for a room type, with its source. */
export interface CityRoomOverride {
  min_area_mm2: number;
  min_width_mm: number;
  source: FigureBasis;
}

/**
 * City-specific room minimums, keyed by the city rule set id (`PlanSiteRuleSet` kind `city`),
 * then by room type. They apply only when the plan names that city; they are never national
 * values. EMPTY on purpose: DS-017 part B (per-city rows) waits on SD-03 (first city), so no
 * verified city value exists yet.
 */
export const CITY_ROOM_OVERRIDES: Readonly<
  Record<string, Partial<Record<RoomType, CityRoomOverride>>>
> = {};

/** The city rule set id a plan names, or null (only a plan site with a `city` rule set). */
export function planCityId(plan: Pick<PlanScene, 'site'>): string | null {
  const rs = plan.site?.rule_set;
  return rs && rs.kind === 'city' ? rs.id : null;
}

/** The regulation minimum the checks use for a room type: the city's override when the plan
 * names a city that has one, otherwise the HBC 2017 rule from `ROOM_MINIMUMS` (unchanged). */
export function roomMinimumFor(
  type: RoomType,
  cityId: string | null,
  overrides: Readonly<
    Record<string, Partial<Record<RoomType, CityRoomOverride>>>
  > = CITY_ROOM_OVERRIDES,
): RoomMinimumRule | undefined {
  const base = ROOM_MINIMUMS[type];
  const city = cityId ? overrides[cityId]?.[type] : undefined;
  if (!city || !base) return base;
  return {
    ...base,
    min_area_mm2: city.min_area_mm2,
    min_width_mm: city.min_width_mm,
    source: `City rule set ${cityId}: ${
      city.source.source_id === TATVA_ASSUMPTION ? 'assumption' : city.source.source_id
    }${'clause' in city.source && city.source.clause ? `, ${city.source.clause}` : ''}`,
  };
}

// ---------------------------------------------------------------------------------------------
// Size guide for the room inspector (DS-051 section 7)

export interface RoomSizeGuide {
  min_area_mm2: number;
  min_width_mm: number;
  /** "Regulation", "Tatva guide" and so on, for the basis badge. */
  min_badge: string;
  min_source: string;
  target_area_mm2: number;
  /** Always "Tatva guide" today: every target is an assumption. */
  target_badge: string;
  target_source: string;
}

/** The size guide for a room type (the first table row of that type), or null for types the
 * table does not size (`other` covers both store and passage, so it has no single guide). */
export function roomSizeGuide(
  type: RoomType,
  cityId: string | null = null,
  home: HomeKind | null = null,
  targetOf: ((home: HomeKind, key: PlanRoomKey) => number | null) | null = null,
): RoomSizeGuide | null {
  if (type === 'other') return null;
  const row = Object.values(ROOM_TABLE).find((r) => r.type === type);
  if (!row) return null;
  const reg = row.min_basis === 'regulation' ? roomMinimumFor(type, cityId) : undefined;
  const target = (home && targetOf?.(home, row.key)) ?? row.target_area_mm2;
  return {
    min_area_mm2: reg ? reg.min_area_mm2 : row.min_area_mm2,
    min_width_mm: reg ? reg.min_width_mm : row.min_width_mm,
    min_badge: basisLabel(row.min_source),
    min_source:
      reg && cityId && CITY_ROOM_OVERRIDES[cityId]?.[type]
        ? reg.source
        : sourceLine(row.min_source),
    target_area_mm2: target,
    target_badge: basisLabel(row.target_source),
    target_source: sourceLine(row.target_source),
  };
}
