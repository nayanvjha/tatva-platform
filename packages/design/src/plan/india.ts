import type { RoomType, WallKind } from '@tatva/contracts';
import { ROOM_MINIMUMS } from '../rules';

/**
 * India room table for the plan generator (spec §10). Minimum areas and widths for habitable
 * rooms, kitchens and bathrooms are the verified Haryana Building Code 2017 values already in
 * `ROOM_MINIMUMS` (RM-01, RM-02, RM-04). Every TARGET size, and the minimums for rooms HBC does not
 * list (pooja, store, utility, balcony, foyer, passage), are Tatva ASSUMPTIONS used only to size
 * generated rooms; they never pass or fail anything on their own.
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
  | 'passage';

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
}

const SRC = 'Tatva assumption (spec 03 §10), not a code value';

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
};

export const ROOM_TABLE_SOURCE = SRC;

/** Passage clear width (ASSUMPTION; 27/01 H5 path example 750 plus walls). */
export const PASSAGE_MM = 1_050;

/** Door clear widths (HBC via 24/01 and 27/01 line 423, verified): habitable 900 x 2100;
 * kitchen, bath and WC 750 x 2000. The main door width of 1,000 is a Tatva ASSUMPTION. */
export const DOOR_WIDTH = { habitable: 900, wet: 750, main: 1_000 } as const;
export const DOOR_HEIGHT = { habitable: 2_100, wet: 2_000 } as const;
export const DOOR_SOURCE =
  'Haryana Building Code 2017 via TATVA-DOCS/24-AI-DESIGN-INTELLIGENCE/01 (verified)';

/** Openable window area at least one eighth of the floor area (HBC, 27/01 line 424, verified). */
export const WINDOW_FLOOR_RATIO = 1 / 8;
export const WINDOW_SOURCE =
  'Haryana Building Code 2017, 1/8 of floor area, via TATVA-DOCS/27/01 (verified)';
export const WINDOW_DEFAULT = { height_mm: 1_200, sill_mm: 900, kitchen_sill_mm: 1_050 } as const;
export const VENTILATOR = { width_mm: 600, height_mm: 450, sill_mm: 1_800 } as const;

export function isWet(type: RoomType): boolean {
  return type === 'bathroom' || type === 'kitchen' || type === 'utility';
}

export function isHabitable(type: RoomType): boolean {
  return Boolean(hbc(type)) && type !== 'kitchen' && type !== 'bathroom';
}

/** Plan floor and wall styles for the 3D view (demo swatches, not products; D-AID-07 rule). */
export const PLAN_MATERIALS: readonly {
  id: string;
  label: string;
  surface: 'floor' | 'wall';
  hex: string;
}[] = [
  { id: 'tile-vitrified-ivory', label: 'Ivory vitrified tile', surface: 'floor', hex: '#E9E1D2' },
  { id: 'marble-white', label: 'White marble', surface: 'floor', hex: '#E7E3DC' },
  { id: 'oak-natural', label: 'Natural oak laminate', surface: 'floor', hex: '#C9A777' },
  { id: 'tile-terracotta', label: 'Terracotta tile', surface: 'floor', hex: '#B5643F' },
  { id: 'kota-stone', label: 'Kota stone', surface: 'floor', hex: '#8E9383' },
  { id: 'paint-ivory', label: 'Warm ivory paint', surface: 'wall', hex: '#F2ECDF' },
  { id: 'paint-olive', label: 'Restrained olive paint', surface: 'wall', hex: '#8C8A6A' },
  { id: 'gypsum-white', label: 'White plaster', surface: 'wall', hex: '#F6F4EF' },
  { id: 'paint-terracotta', label: 'Terracotta lime wash', surface: 'wall', hex: '#C98B6B' },
];

export function planMaterial(id: string) {
  return PLAN_MATERIALS.find((m) => m.id === id);
}

/** Vastu zones as preferences only (spec §7.1 PL-VASTU), read only when the person turned Vastu on
 * and set the facing. Never a code; the source is popular practice, labelled as such. */
export const VASTU_PREFERENCES: readonly {
  id: string;
  types: RoomType[];
  zone: 'ne' | 'se' | 'sw' | 'nw';
  text: string;
}[] = [
  {
    id: 'PL-VASTU-01',
    types: ['kitchen'],
    zone: 'se',
    text: 'Kitchen in the south-east part of the home',
  },
  {
    id: 'PL-VASTU-02',
    types: ['master_bedroom'],
    zone: 'sw',
    text: 'Master bedroom in the south-west part of the home',
  },
  {
    id: 'PL-VASTU-03',
    types: ['pooja'],
    zone: 'ne',
    text: 'Pooja room in the north-east part of the home',
  },
];
export const VASTU_SOURCE =
  'Popular Vastu practice: a preference, not a building rule (29-KB _CONVENTIONS rule 6)';

/** Fixed colours for the 3D view (lighting and glass), kept with the materials. */
export const SCENE_COLOURS = {
  glass: '#9EC3DA',
  ground: '#E6E1D6',
  sky: '#FFFFFF',
  skyGround: '#B8AE9C',
  sun: '#FFF4E0',
  wall: '#F2ECDF',
  floor: '#E9E1D2',
} as const;

/**
 * Wall types (DS-014 sub-task 7, D-DS-111). Per type: the display name, the default thickness a new
 * wall of that type gets, whether it is an external wall for the RERA carpet area, how the 2D
 * drawing shows it, the 3D material and where the default came from. Every thickness is editable;
 * the defaults are Tatva ASSUMPTIONS, never code values.
 */
export interface WallTypeSpec {
  kind: WallKind;
  label: string;
  default_mm: number;
  /** Counts as an external wall in the RERA carpet area (Act 2016, section 2(k)). */
  external: boolean;
  /** 2D drawing: `solid` is a filled band; `outline` is a thin double line (glass). */
  line: 'solid' | 'outline';
  fill: string;
  stroke: string | null;
  material: 'exterior' | 'interior' | 'partition' | 'glass';
  basis: string;
}

export const WALL_TYPES: Record<WallKind, WallTypeSpec> = {
  exterior: {
    kind: 'exterior',
    label: 'External',
    default_mm: 230,
    external: true,
    line: 'solid',
    fill: '#2B2A27',
    stroke: null,
    material: 'exterior',
    basis:
      'Tatva ASSUMPTION: 230 mm (9 inch) brick, common Indian practice; the default only (PS-1)',
  },
  interior: {
    kind: 'interior',
    label: 'Internal',
    default_mm: 115,
    external: false,
    line: 'solid',
    fill: '#2B2A27',
    stroke: null,
    material: 'interior',
    basis:
      'Tatva ASSUMPTION: 115 mm (4.5 inch) half-brick, common Indian practice; the default only (PS-1)',
  },
  partition: {
    kind: 'partition',
    label: 'Partition',
    default_mm: 75,
    external: false,
    line: 'solid',
    fill: '#5C5A54',
    stroke: null,
    material: 'partition',
    basis:
      'Tatva ASSUMPTION (D-DS-111): 75 mm, because board-and-stud or panel partitions are usually thinner than a half-brick wall',
  },
  glass: {
    kind: 'glass',
    label: 'Glass',
    default_mm: 50,
    external: false,
    line: 'outline',
    fill: '#9EC3DA',
    stroke: '#4E7FA3',
    material: 'glass',
    basis:
      'Tatva ASSUMPTION (D-DS-111): 50 mm, the least wall thickness the plan allows, for a framed glass wall; real frames vary',
  },
};

/** The display order of wall types in the inspector. */
export const WALL_TYPE_ORDER: readonly WallKind[] = ['exterior', 'interior', 'partition', 'glass'];

/**
 * Room types that are not part of an apartment's net usable floor area for the RERA carpet area:
 * the Act excludes the exclusive balcony or verandah area and the exclusive open terrace area
 * (section 2(k)). The plan has one such type, `balcony`; there is no verandah, terrace or service
 * shaft type, so none is modelled.
 */
export const CARPET_EXCLUDED_ROOM_TYPES: readonly RoomType[] = ['balcony'];

/**
 * The RERA carpet area source (DS-014 sub-task 12). Read from the Gazette of India copy hosted by
 * the Government of Tripura (DS-017 source S6), because the India Code copy did not load on
 * 8 Nov 2026 (DS-017 source S7: HTTP 504).
 */
export const RERA_CARPET_SOURCE = {
  act: 'The Real Estate (Regulation and Development) Act, 2016 (No. 16 of 2016)',
  clause: 'section 2(k) and its Explanation',
  url: 'https://udd.tripura.gov.in/sites/default/files/2023-10/The%20Real%20Estate%20%28Regulation%20And%20Development%20%29%20Act%2C%202016_compressed.pdf',
  gazette: 'Gazette of India Extraordinary, Part II section 1, No. 17, 26 March 2016',
  read_on: '8 November 2026',
  /** A paraphrase, not the statute's words. */
  summary:
    'Net usable floor area of an apartment, including the area under its internal partition walls, excluding the area under external walls, service shafts, the exclusive balcony or verandah area and the exclusive open terrace area.',
} as const;

export const RERA_CARPET_CITATION = `${RERA_CARPET_SOURCE.act}, ${RERA_CARPET_SOURCE.clause}; ${RERA_CARPET_SOURCE.gazette}; ${RERA_CARPET_SOURCE.url}; read ${RERA_CARPET_SOURCE.read_on}`;

/** Built-up area (DS-014 sub-task 13, D-DS-112): neither the RERA Act nor the national rows of
 * DS-017 define it, so this is Tatva's own definition. */
export const BUILT_UP_DEFINITION =
  'Tatva definition, not a statutory term: the floor area of every closed room (balconies included) plus the area under all the walls around them.';

/**
 * Generator v2 adjacency rules (DS-019 sub-task 4, D-DS-155). Which rooms should touch, or should
 * not open into each other, and why. Every row is a Tatva ASSUMPTION about good layouts (or a
 * preference the person chose); none is a regulation. `must` rows are hard requirements for a
 * variant to be returned; `should` rows count in the adjacency score; `avoid` rows count against
 * it. There is no Vastu row here: new Vastu content waits on SD-13 (DS-051), and the Vastu
 * preference score reads only `VASTU_PREFERENCES`.
 */
export type AdjacencyKind = 'must' | 'should' | 'avoid';

export interface AdjacencyRule {
  id: string;
  kind: AdjacencyKind;
  /** `assumption`: Tatva's judgement of good practice; `preference`: shown only when chosen. */
  basis: 'assumption' | 'preference';
  /** Relative weight inside its kind (Tatva assumption). */
  weight: number;
  /** A plain one-line reason, shown in reasons and the decision log. */
  reason: string;
}

export const ADJACENCY_RULES = {
  attached_bath: {
    id: 'ADJ-01',
    kind: 'must',
    basis: 'assumption',
    weight: 1,
    reason: 'An attached bathroom opens only from its own bedroom.',
  },
  entrance_living: {
    id: 'ADJ-02',
    kind: 'must',
    basis: 'assumption',
    weight: 1,
    reason: 'The main door opens into the foyer or the living room.',
  },
  kitchen_dining: {
    id: 'ADJ-03',
    kind: 'should',
    basis: 'assumption',
    weight: 3,
    reason: 'The kitchen sits beside the dining area, so food does not cross the home.',
  },
  living_dining: {
    id: 'ADJ-04',
    kind: 'should',
    basis: 'assumption',
    weight: 2,
    reason: 'Living and dining sit together as the shared part of the home.',
  },
  foyer_living: {
    id: 'ADJ-05',
    kind: 'should',
    basis: 'assumption',
    weight: 2,
    reason: 'The foyer leads straight into the living room.',
  },
  utility_kitchen: {
    id: 'ADJ-06',
    kind: 'should',
    basis: 'assumption',
    weight: 2,
    reason: 'The utility (wash area) sits beside the kitchen.',
  },
  bedroom_outside: {
    id: 'ADJ-07',
    kind: 'should',
    basis: 'assumption',
    weight: 2,
    reason: 'Every bedroom has an outside wall for daylight and air.',
  },
  wet_cluster: {
    id: 'ADJ-08',
    kind: 'should',
    basis: 'assumption',
    weight: 1,
    reason: 'Bathrooms, kitchen and utility share walls, so plumbing runs stay short.',
  },
  study_living: {
    id: 'ADJ-09',
    kind: 'should',
    basis: 'assumption',
    weight: 1,
    reason: 'The study is reached without going through a bedroom.',
  },
  bath_door_kitchen: {
    id: 'ADJ-10',
    kind: 'avoid',
    basis: 'assumption',
    weight: 2,
    reason: 'A bathroom door should not open into the kitchen or dining area.',
  },
} as const satisfies Record<string, AdjacencyRule>;

export type AdjacencyRuleKey = keyof typeof ADJACENCY_RULES;
