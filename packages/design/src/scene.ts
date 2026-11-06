import {
  type CeilingDesign,
  DESIGN_SCENE_SCHEMA_VERSION,
  type DesignScene,
  type DesignSceneAny,
  type Measurement,
  type RoomType,
  type SceneOrigin,
} from '@tatva/contracts';

export const NO_CEILING: CeilingDesign = {
  style: 'none',
  drop_mm: 0,
  band_mm: 0,
  corner_radius_mm: 0,
  material_id: null,
};

/** Default plus-or-minus by source (24/04 §5.1; these defaults are assumptions there too). */
export function defaultUncertainty(source: Measurement['source'], valueMm: number): number {
  switch (source) {
    case 'laser':
    case 'lidar_scan':
    case 'cad_import':
      return 5;
    case 'tape':
      return 10;
    case 'pdf_scaled':
      return Math.ceil(valueMm * 0.01);
    default:
      // Photos and guesses give proportions only (24/04 §5.1); 10 percent is shown as a range.
      return Math.ceil(valueMm * 0.1);
  }
}

/** State follows source and the on-site confirmation (24/08 D-3, D-TB-03): tape, laser and scan
 * readings are site verified only once the person says they measured in the room; scaled plans and
 * CAD imports are calibrated; everything else, and any unconfirmed on-site source, is estimated. */
export function stateForSource(
  source: Measurement['source'],
  onSite = false,
): Measurement['state'] {
  switch (source) {
    case 'tape':
    case 'laser':
    case 'lidar_scan':
      return onSite ? 'site_verified' : 'estimated';
    case 'cad_import':
    case 'pdf_scaled':
      return 'calibrated';
    default:
      return 'estimated';
  }
}

export function measurement(
  valueMm: number,
  source: Measurement['source'],
  options: { onSite?: boolean; note?: string } = {},
): Measurement {
  const value_mm = Math.round(valueMm);
  return {
    value_mm,
    state: stateForSource(source, options.onSite),
    source,
    uncertainty_mm: defaultUncertainty(source, value_mm),
    note: options.note ?? null,
    ...(options.onSite ? { on_site_confirmed: true } : {}),
  };
}

const isMeasurement = (v: unknown): v is Measurement =>
  typeof v === 'object' &&
  v !== null &&
  typeof (v as Measurement).value_mm === 'number' &&
  typeof (v as Measurement).source === 'string' &&
  typeof (v as Measurement).state === 'string';

/** A copy of the scene with every measurement's state recomputed from its source and confirmation,
 * so a client cannot store "site verified" it was never given (D-TB-03). v1 or v2 (every
 * measurement in notches, columns, beams and services too). */
export function normaliseSceneStates<S extends DesignSceneAny>(scene: S): S {
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk);
    if (typeof v !== 'object' || v === null) return v;
    if (isMeasurement(v)) {
      return { ...v, state: stateForSource(v.source, v.on_site_confirmed === true) };
    }
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
  };
  return walk(scene) as S;
}

export interface BlankSceneInput {
  name: string;
  roomType: RoomType;
  width: Measurement;
  depth: Measurement;
  ceilingHeight: Measurement;
  airConditioned?: boolean;
  origin?: SceneOrigin;
}

export function createBlankScene(input: BlankSceneInput): DesignScene {
  return {
    schema_version: DESIGN_SCENE_SCHEMA_VERSION,
    units: 'mm',
    room: {
      id: 'room',
      name: input.name,
      room_type: input.roomType,
      shape: 'rectangle',
      width: input.width,
      depth: input.depth,
      ceiling_height: input.ceilingHeight,
      air_conditioned: input.airConditioned ?? false,
      openings: [],
      floor_material_id: null,
      wall_material_id: 'paint-ivory',
    },
    ceiling: NO_CEILING,
    objects: [],
    origin: input.origin ?? { kind: 'blank', idea_id: null, strategy: null },
  };
}
