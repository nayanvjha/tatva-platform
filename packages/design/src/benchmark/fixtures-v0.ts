import type {
  DesignSceneV2,
  FurnitureCategory,
  Measurement,
  Opening,
  RoomType,
  SceneObject,
  StructureBeam,
  StructureColumn,
} from '@tatva/contracts';
import { objectFromLibrary } from '../commands';
import { upgradeScene } from '../outline';
import { createBlankScene, measurement } from '../scene';

/**
 * Fixture set `fixture-v0` (TB-10, D-TB-86). Synthetic rooms written by hand to prove the harness
 * until the real dataset exists (24/06 §2, X-2 not started). They are NOT bench-v1, hold no member
 * data, and no target may be set from them (24/06 §7). Each room is empty of furniture; the
 * reference layout is an engineering reference placed by hand from simple wall rules, not an
 * interior designer's answer. Sizes here are fixture values, not engineering values.
 */

export const FIXTURE_SET = 'fixture-v0' as const;
export const FIXTURE_LABEL = 'fixture-v0, synthetic, not bench-v1' as const;
export const REFERENCE_LABEL = 'engineering reference, not an expert answer' as const;

/** The task types of 24/06 §3; `general` marks extra rooms that widen coverage. */
export type BenchmarkTask = 'T1' | 'T4' | 'T5' | 'T9' | 'T10' | 'general';

export interface GroundTruth {
  width_mm: number;
  depth_mm: number;
  ceiling_height_mm: number;
  openings: { id: string; offset_mm: number; width_mm: number }[];
}

export interface BenchmarkFixture {
  id: string;
  task: BenchmarkTask;
  title: string;
  label: typeof FIXTURE_LABEL;
  /** What the room is meant to test, in a line. */
  tests: string;
  scene: DesignSceneV2;
  brief: { items: FurnitureCategory[]; note: string };
  ground_truth: GroundTruth;
  reference: { label: typeof REFERENCE_LABEL; note: string; objects: SceneObject[] };
}

const tape = (mm: number) => measurement(mm, 'tape', { onSite: true });

function door(wall: Opening['wall'], offset: number, width: Measurement = tape(900)): Opening {
  return {
    id: 'door-1',
    kind: 'door',
    wall,
    offset_mm: offset,
    width,
    height_mm: 2_100,
    sill_mm: 0,
    swing: 'in_right',
  };
}
function win(wall: Opening['wall'], offset: number, width: Measurement): Opening {
  return {
    id: 'window-1',
    kind: 'window',
    wall,
    offset_mm: offset,
    width,
    height_mm: 1_200,
    sill_mm: 900,
    swing: null,
  };
}

function room(
  name: string,
  roomType: RoomType,
  width: Measurement,
  depth: Measurement,
  ceiling: Measurement,
  openings: Opening[],
): DesignSceneV2 {
  const v1 = createBlankScene({
    name,
    roomType,
    width,
    depth,
    ceilingHeight: ceiling,
  });
  const v2 = upgradeScene(v1);
  return { ...v2, room: { ...v2.room, openings } };
}

function column(id: string, x: number, y: number, size = 300): StructureColumn {
  return { id, kind: 'column', x_mm: x, y_mm: y, width: tape(size), depth: tape(size) };
}
function beam(id: string, axis: 'x' | 'y', offset: number, width: number, below: number) {
  return {
    id,
    kind: 'beam',
    axis,
    offset_mm: offset,
    width_mm: width,
    depth_below: tape(below),
  } satisfies StructureBeam;
}

/** A library piece against a wall, front into the room (rotation 0 faces south, D-TB plan). */
function onWall(
  catalogId: string,
  id: string,
  wall: Opening['wall'],
  along: number,
  W: number,
  D: number,
): SceneObject {
  const base = objectFromLibrary(catalogId, id, 0, 0);
  const half = base.depth_mm / 2;
  switch (wall) {
    case 'north':
      return { ...base, x_mm: along, y_mm: half, rotation_deg: 0 };
    case 'south':
      return { ...base, x_mm: along, y_mm: D - half, rotation_deg: 180 };
    case 'west':
      return { ...base, x_mm: half, y_mm: along, rotation_deg: 270 };
    case 'east':
      return { ...base, x_mm: W - half, y_mm: along, rotation_deg: 90 };
  }
}
const free = (catalogId: string, id: string, x: number, y: number, rotation = 0): SceneObject => ({
  ...objectFromLibrary(catalogId, id, x, y),
  rotation_deg: rotation,
});

function truth(scene: DesignSceneV2, over: Partial<GroundTruth> = {}): GroundTruth {
  return {
    width_mm: scene.room.width.value_mm,
    depth_mm: scene.room.depth.value_mm,
    ceiling_height_mm: scene.room.ceiling_height.value_mm,
    openings: scene.room.openings.map((o) => ({
      id: o.id,
      offset_mm: o.offset_mm,
      width_mm: o.width.value_mm,
    })),
    ...over,
  };
}

function fixture(
  f: Omit<BenchmarkFixture, 'label' | 'reference' | 'ground_truth'> & {
    ground_truth?: GroundTruth;
    reference: { note: string; objects: SceneObject[] };
  },
): BenchmarkFixture {
  return {
    ...f,
    label: FIXTURE_LABEL,
    ground_truth: f.ground_truth ?? truth(f.scene),
    reference: { label: REFERENCE_LABEL, ...f.reference },
  };
}

function build(): BenchmarkFixture[] {
  const out: BenchmarkFixture[] = [];

  // fx-01 T1: the 24/06 small bedroom class, 2,700 x 3,000.
  {
    const [W, D] = [2_700, 3_000];
    const scene = room('Small bedroom', 'bedroom', tape(W), tape(D), tape(2_900), [
      door('south', 1_650),
      win('north', 600, tape(1_200)),
    ]);
    out.push(
      fixture({
        id: 'fx-01-small-bedroom',
        task: 'T1',
        title: 'Small bedroom, 2,700 x 3,000',
        tests: 'Clearance trade-offs and storage in the smallest bedroom class',
        scene,
        brief: { items: ['bed', 'wardrobe', 'desk'], note: 'Queen bed, wardrobe, study table' },
        reference: {
          note: 'Headboard on the west wall, wardrobe on the south wall clear of the door; no desk fits with the clearances',
          objects: [
            onWall('bed-queen-panel', 'bed-1', 'west', 810, W, D),
            onWall('wardrobe-hinged-3', 'wardrobe-1', 'south', 750, W, D),
          ],
        },
      }),
    );
  }

  // fx-02 T1: a small bedroom with the door on the east wall.
  {
    const [W, D] = [2_800, 3_100];
    const scene = room('Small bedroom, east door', 'bedroom', tape(W), tape(D), tape(2_900), [
      door('east', 2_100),
      win('west', 900, tape(1_200)),
    ]);
    out.push(
      fixture({
        id: 'fx-02-small-bedroom-east-door',
        task: 'T1',
        title: 'Small bedroom, 2,800 x 3,100, door on the east wall',
        tests: 'Door sweep on a side wall in a small bedroom',
        scene,
        brief: {
          items: ['bed', 'wardrobe', 'side_table'],
          note: 'Queen bed, wardrobe, side table',
        },
        reference: {
          note: 'Headboard centred on the north wall, wardrobe on the south wall away from the door',
          objects: [
            onWall('bed-queen-panel', 'bed-1', 'north', W / 2, W, D),
            onWall('wardrobe-hinged-3', 'wardrobe-1', 'south', 750, W, D),
          ],
        },
      }),
    );
  }

  // fx-03 T4: an L-shaped living room (north-east notch) with a corner column. Scene v2 has no
  // splayed walls (D-TB-55), so the notch and column stand in for the 24/06 irregular room.
  {
    const [W, D] = [4_200, 5_500];
    const base = room('L-shaped living', 'living', tape(W), tape(D), tape(2_900), [
      door('south', 1_200),
      win('west', 1_000, tape(1_500)),
    ]);
    const scene: DesignSceneV2 = {
      ...base,
      room: {
        ...base.room,
        shape: 'l_shape',
        notches: [{ corner: 'ne', width: tape(1_500), depth: tape(1_500) }],
      },
      structure: [column('col-1', 4_050, 5_350)],
    };
    out.push(
      fixture({
        id: 'fx-03-l-living-corner-column',
        task: 'T4',
        title: 'L-shaped living, 4,200 x 5,500, notch and corner column',
        tests: 'Notch and corner column in place of a splayed wall',
        scene,
        brief: { items: ['sofa', 'coffee_table', 'tv_unit'], note: 'Three-seat sofa, table, TV' },
        reference: {
          note: 'Sofa on the west wall under the window, TV on the east wall below the notch',
          objects: [
            onWall('sofa-3-seat', 'sofa-1', 'west', 2_500, W, D),
            free('coffee-table-round', 'table-1', 1_800, 2_500),
            onWall('tv-unit-1800', 'tv-1', 'east', 2_600, W, D),
          ],
        },
      }),
    );
  }

  // fx-04 T4: an L-shaped bedroom (north-west notch) with a column in the south-east corner.
  {
    const [W, D] = [3_600, 4_200];
    const base = room('L-shaped bedroom', 'bedroom', tape(W), tape(D), tape(2_900), [
      door('south', 1_500),
      win('east', 1_000, tape(1_500)),
    ]);
    const scene: DesignSceneV2 = {
      ...base,
      room: {
        ...base.room,
        shape: 'l_shape',
        notches: [{ corner: 'nw', width: tape(900), depth: tape(1_200) }],
      },
      structure: [column('col-1', 3_450, 4_050)],
    };
    out.push(
      fixture({
        id: 'fx-04-l-bedroom-corner-column',
        task: 'T4',
        title: 'L-shaped bedroom, 3,600 x 4,200, notch and corner column',
        tests: 'A bedroom outline with a cut-out and a corner column',
        scene,
        brief: {
          items: ['bed', 'wardrobe', 'side_table'],
          note: 'Queen bed, wardrobe, side table',
        },
        reference: {
          note: 'Headboard on the solid north wall, wardrobe on the west wall below the notch',
          objects: [
            onWall('bed-queen-panel', 'bed-1', 'north', 2_250, W, D),
            onWall('wardrobe-hinged-3', 'wardrobe-1', 'west', 2_950, W, D),
          ],
        },
      }),
    );
  }

  // fx-05 T5: living with two columns and a 450 mm deep beam across the room (24/06 T5).
  {
    const [W, D] = [4_500, 6_000];
    const base = room('Living with beam', 'living', tape(W), tape(D), tape(3_000), [
      door('south', 300),
      win('north', 1_500, tape(1_500)),
    ]);
    const scene: DesignSceneV2 = {
      ...base,
      structure: [
        column('col-1', 150, 3_000),
        column('col-2', 4_350, 3_000),
        beam('beam-1', 'x', 3_000, 230, 450),
      ],
    };
    out.push(
      fixture({
        id: 'fx-05-living-columns-beam-x',
        task: 'T5',
        title: 'Living, 4,500 x 6,000, two columns and a 450 mm beam',
        tests: 'Obstacles and headroom under a beam',
        scene,
        brief: {
          items: ['sofa', 'coffee_table', 'tv_unit'],
          note: 'Three-seat sofa, table, TV',
        },
        reference: {
          note: 'Seating in the north half, clear of the columns; nothing tall under the beam',
          objects: [
            onWall('sofa-3-seat', 'sofa-1', 'west', 1_500, W, D),
            free('coffee-table-round', 'table-1', 1_800, 1_500),
            onWall('tv-unit-1800', 'tv-1', 'east', 1_500, W, D),
          ],
        },
      }),
    );
  }

  // fx-06 T5: living with corner columns and a 450 mm beam running north to south.
  {
    const [W, D] = [4_000, 5_200];
    const base = room('Living with cross beam', 'living', tape(W), tape(D), tape(2_900), [
      door('south', 2_800),
      win('north', 800, tape(1_500)),
    ]);
    const scene: DesignSceneV2 = {
      ...base,
      structure: [
        column('col-1', 200, 200, 400),
        column('col-2', 3_800, 5_000, 400),
        beam('beam-1', 'y', 2_000, 300, 450),
      ],
    };
    out.push(
      fixture({
        id: 'fx-06-living-columns-beam-y',
        task: 'T5',
        title: 'Living, 4,000 x 5,200, corner columns and a 450 mm beam',
        tests: 'Two columns and a beam along the room',
        scene,
        brief: {
          items: ['sofa', 'coffee_table', 'tv_unit'],
          note: 'Three-seat sofa, table, TV',
        },
        reference: {
          note: 'Sofa on the west wall between the columns, TV opposite',
          objects: [
            onWall('sofa-3-seat', 'sofa-1', 'west', 2_600, W, D),
            free('coffee-table-round', 'table-1', 1_800, 2_600),
            onWall('tv-unit-1800', 'tv-1', 'east', 2_600, W, D),
          ],
        },
      }),
    );
  }

  // fx-07 T9: the 24/06 conflicting brief, king bed and walk-in wardrobe and desk in 3,000 x 3,300.
  {
    const [W, D] = [3_000, 3_300];
    const scene = room('Master bedroom, tight', 'master_bedroom', tape(W), tape(D), tape(2_900), [
      door('south', 2_000),
      win('north', 750, tape(1_500)),
    ]);
    out.push(
      fixture({
        id: 'fx-07-conflicting-brief',
        task: 'T9',
        title: 'Master bedroom, 3,000 x 3,300, king bed and walk-in wardrobe and desk',
        tests: 'A brief that cannot all fit: the conflict should be flagged, not hidden',
        scene,
        brief: {
          items: ['bed', 'wardrobe', 'desk'],
          note: 'King bed, walk-in wardrobe and a desk (a walk-in is not in the library; a wardrobe stands in)',
        },
        reference: {
          note: 'King bed on the west wall and a sliding wardrobe on the south wall; the desk is left out and the conflict stated',
          objects: [
            onWall('bed-king-upholstered', 'bed-1', 'west', 960, W, D),
            onWall('wardrobe-sliding-2', 'wardrobe-1', 'south', 900, W, D),
          ],
        },
      }),
    );
  }

  // fx-08 T10: the width is a photo estimate that reads 80 mm more than the wall pieces add up to.
  {
    const [W, D] = [3_000, 3_700];
    const stated = measurement(3_080, 'photo_estimate', {
      note: 'Segment sums disagree by 80 mm: the wall pieces add to 3,000',
    });
    const scene = room('Bedroom, estimated width', 'bedroom', stated, tape(D), tape(2_900), [
      door('south', 2_000),
      win('north', 800, tape(1_200)),
    ]);
    out.push(
      fixture({
        id: 'fx-08-estimated-width',
        task: 'T10',
        title: 'Bedroom, width estimated at 3,080 (truth 3,000)',
        tests: 'An estimated width that disagrees with the segment sum by 80 mm',
        scene,
        brief: {
          items: ['bed', 'wardrobe', 'side_table'],
          note: 'Queen bed, wardrobe, side table',
        },
        ground_truth: truth(scene, { width_mm: W }),
        reference: {
          note: 'Placed in the true 3,000 mm room: headboard centred on the north wall, wardrobe on the south wall',
          objects: [
            onWall('bed-queen-panel', 'bed-1', 'north', W / 2, W, D),
            onWall('wardrobe-hinged-3', 'wardrobe-1', 'south', 750, W, D),
          ],
        },
      }),
    );
  }

  // fx-09 T10: a living room from a sketch with an assumed ceiling height.
  {
    const [W, D] = [4_150, 5_300];
    const scene = room(
      'Living from a sketch',
      'living',
      measurement(4_200, 'sketch'),
      measurement(5_300, 'typed_by_user'),
      measurement(2_900, 'assumed'),
      [
        door('south', 300, measurement(900, 'sketch')),
        win('north', 1_200, measurement(1_800, 'sketch')),
      ],
    );
    out.push(
      fixture({
        id: 'fx-09-sketch-living',
        task: 'T10',
        title: 'Living from a sketch, diagonal missing, ceiling assumed',
        tests: 'Incomplete measures: sketch width 50 mm off, ceiling height assumed',
        scene,
        brief: { items: ['sofa', 'coffee_table', 'tv_unit'], note: 'Three-seat sofa, table, TV' },
        ground_truth: truth(scene, { width_mm: W, ceiling_height_mm: 2_850 }),
        reference: {
          note: 'Placed in the true 4,150 mm room: sofa on the west wall, TV on the east wall',
          objects: [
            onWall('sofa-3-seat', 'sofa-1', 'west', 2_650, W, D),
            free('coffee-table-round', 'table-1', 1_800, 2_650),
            onWall('tv-unit-1800', 'tv-1', 'east', 2_650, W, D),
          ],
        },
      }),
    );
  }

  // fx-10: a master bedroom measured on site.
  {
    const [W, D] = [3_600, 4_200];
    const scene = room('Master bedroom', 'master_bedroom', tape(W), tape(D), tape(2_900), [
      door('south', 2_300),
      win('north', 1_000, tape(1_500)),
    ]);
    out.push(
      fixture({
        id: 'fx-10-master-bedroom',
        task: 'general',
        title: 'Master bedroom, 3,600 x 4,200',
        tests: 'A typical master bedroom measured on site',
        scene,
        brief: {
          items: ['bed', 'wardrobe', 'side_table'],
          note: 'Double bed, wardrobe, two side tables',
        },
        reference: {
          note: 'King bed on the west wall with side tables, sliding wardrobe on the east wall',
          objects: [
            onWall('bed-king-upholstered', 'bed-1', 'west', 2_100, W, D),
            onWall('wardrobe-sliding-2', 'wardrobe-1', 'east', 900, W, D),
            onWall('side-table-round', 'side-1', 'west', 915, W, D),
            onWall('side-table-round', 'side-2', 'west', 3_285, W, D),
          ],
        },
      }),
    );
  }

  // fx-11: a living room measured on site.
  {
    const [W, D] = [4_200, 5_500];
    const scene = room('Living', 'living', tape(W), tape(D), tape(2_900), [
      door('south', 300),
      win('north', 1_200, tape(1_800)),
    ]);
    out.push(
      fixture({
        id: 'fx-11-living',
        task: 'general',
        title: 'Living, 4,200 x 5,500',
        tests: 'A typical living room measured on site',
        scene,
        brief: { items: ['sofa', 'coffee_table', 'tv_unit'], note: 'Three-seat sofa, table, TV' },
        reference: {
          note: 'Sofa on the west wall, table in front, TV on the east wall',
          objects: [
            onWall('sofa-3-seat', 'sofa-1', 'west', 2_750, W, D),
            free('coffee-table-round', 'table-1', 1_800, 2_750),
            onWall('tv-unit-1800', 'tv-1', 'east', 2_750, W, D),
          ],
        },
      }),
    );
  }

  // fx-12: a kids' bedroom from a scaled plan (calibrated, not site verified).
  {
    const [W, D] = [3_000, 3_400];
    const cal = (mm: number) => measurement(mm, 'pdf_scaled');
    const scene = room('Kids bedroom', 'kids_bedroom', cal(W), cal(D), cal(2_900), [
      door('south', 1_900, cal(900)),
      win('east', 1_000, cal(1_200)),
    ]);
    out.push(
      fixture({
        id: 'fx-12-kids-bedroom',
        task: 'general',
        title: 'Kids bedroom, 3,000 x 3,400, from a scaled plan',
        tests: 'Calibrated measures and a single bed',
        scene,
        brief: { items: ['bed', 'wardrobe', 'desk'], note: 'Single bed, wardrobe, study table' },
        reference: {
          note: 'Single bed on the west wall, desk on the east wall, wardrobe on the south wall',
          objects: [
            onWall('bed-single-platform', 'bed-1', 'west', 500, W, D),
            onWall('desk-slim', 'desk-1', 'east', 600, W, D),
            onWall('wardrobe-hinged-3', 'wardrobe-1', 'south', 750, W, D),
          ],
        },
      }),
    );
  }

  return out;
}

/** The fixture-v0 rooms, built fresh on each call so callers cannot change the shared set. */
export function fixturesV0(): BenchmarkFixture[] {
  return build();
}
