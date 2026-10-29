import {
  type CeilingDesign,
  DESIGN_SCENE_SCHEMA_VERSION,
  type DesignScene,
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

/** State follows source: tape, laser and scan are site-verified only once the person says they
 * measured on site; scaled plans are calibrated; everything else is estimated (24/08 D-3). */
export function stateForSource(source: Measurement['source']): Measurement['state'] {
  switch (source) {
    case 'tape':
    case 'laser':
    case 'lidar_scan':
      return 'site_verified';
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
  note?: string,
): Measurement {
  const value_mm = Math.round(valueMm);
  return {
    value_mm,
    state: stateForSource(source),
    source,
    uncertainty_mm: defaultUncertainty(source, value_mm),
    note: note ?? null,
  };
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
