import type { RoomType, WallKind } from '@tatva/contracts';
import { ROOM_MINIMUMS } from '../rules';

/**
 * DS-051: the India home data lives in `./india/` (sources, room table, typologies, storage,
 * regional materials, Vastu preferences). It is re-exported here so existing imports of
 * `./india` keep working unchanged.
 */
export * from './india/index';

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
/** BF-045: 600 x 500 mm = 0.30 m2, which meets the Haryana Building Code 2017 7.4(1) figure for a
 * combined bath and WC (an opening of 0.3 m2 on an outside wall, at least 0.3 m wide), via
 * TATVA-DOCS/24-AI-DESIGN-INTELLIGENCE/research/06 row RM-06 (verified). The sill of 1,800 mm is a
 * Tatva ASSUMPTION, as before. */
export const VENTILATOR = { width_mm: 600, height_mm: 500, sill_mm: 1_800 } as const;

export function isWet(type: RoomType): boolean {
  return type === 'bathroom' || type === 'kitchen' || type === 'utility';
}

export function isHabitable(type: RoomType): boolean {
  return Boolean(ROOM_MINIMUMS[type]) && type !== 'kitchen' && type !== 'bathroom';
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

/** DS-051: `VASTU_PREFERENCES` and `VASTU_SOURCE` moved to `./india/vastu.ts` (re-exported). */

/** Fixed colours for the 3D view (lighting and glass), kept with the materials. */
export const SCENE_COLOURS = {
  glass: '#9EC3DA',
  ground: '#E6E1D6',
  sky: '#FFFFFF',
  skyGround: '#B8AE9C',
  sun: '#FFF4E0',
  wall: '#F2ECDF',
  floor: '#E9E1D2',
  /** BF-090: generic furniture boxes in 3D, a neutral that is not a product colour. */
  furniture: '#CBBFA9',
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
  // BF-044 (D-BF-0443): the car porch and the elders' bedroom.
  parking_entrance: {
    id: 'ADJ-11',
    kind: 'must',
    basis: 'assumption',
    weight: 1,
    reason: 'The car porch is on the road side, open to the road for the full width of its cars.',
  },
  parking_hall: {
    id: 'ADJ-12',
    kind: 'should',
    basis: 'assumption',
    weight: 1,
    reason: 'The car porch is beside the foyer or the living room.',
  },
  elders_bath: {
    id: 'ADJ-13',
    kind: 'must',
    basis: 'assumption',
    weight: 1,
    reason:
      "The elders' bedroom has its own bathroom, or a common bathroom next to it a few steps from its door.",
  },
} as const satisfies Record<string, AdjacencyRule>;

/** BF-044 (D-BF-0442): the longest door to door walk from the elders' bedroom to a common
 * bathroom beside it (a Tatva assumption, a starting value). */
export const ELDERS_BATH_PATH_MM = 3_000;

export type AdjacencyRuleKey = keyof typeof ADJACENCY_RULES;
