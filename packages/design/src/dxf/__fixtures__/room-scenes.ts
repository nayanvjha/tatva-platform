import type { DesignScene, DesignSceneV2, Opening } from '@tatva/contracts';
import { objectFromLibrary } from '../../commands';
import { upgradeScene } from '../../outline';
import { createBlankScene, measurement } from '../../scene';

/**
 * DS-062: the three TB-10 room fixtures (copied from `tb10.test.ts`, which keeps its own copies
 * unchanged), so the room DXF golden files can be compared byte for byte. Test-only: excluded from
 * the build.
 */

const tape = (mm: number) => measurement(mm, 'tape', { onSite: true });

const door: Opening = {
  id: 'door-1',
  kind: 'door',
  wall: 'south',
  offset_mm: 2_300,
  width: tape(900),
  height_mm: 2_100,
  sill_mm: 0,
  swing: 'in_right',
};
const windowOpening: Opening = {
  id: 'window-1',
  kind: 'window',
  wall: 'north',
  offset_mm: 1_000,
  width: tape(1_500),
  height_mm: 1_200,
  sill_mm: 900,
  swing: null,
};

/** The TB-10 bedroom: a 3.6 x 4.2 m rectangle (a v1 scene), with a door, a window and three
 * objects. `photo_estimate` makes the width an estimate of 3,080 mm. */
export function bedroom(source: 'tape' | 'photo_estimate' = 'tape'): DesignScene {
  const m = (mm: number) => (source === 'tape' ? tape(mm) : measurement(mm, 'photo_estimate'));
  const scene = createBlankScene({
    name: 'Master bedroom',
    roomType: 'master_bedroom',
    width: m(source === 'tape' ? 3_600 : 3_080),
    depth: tape(4_200),
    ceilingHeight: tape(2_900),
  });
  return {
    ...scene,
    room: { ...scene.room, openings: [door, windowOpening] },
    objects: [
      objectFromLibrary('bed-queen-panel', 'bed-1', 1_800, 1_050),
      {
        ...objectFromLibrary('wardrobe-hinged-3', 'wardrobe-1', 300, 2_900),
        rotation_deg: 270,
      },
      { ...objectFromLibrary('side-table-round', 'side-1', 800, 225), material_id: 'teak-honey' },
    ],
  };
}

const column = (id: string, x: number, y: number) => ({
  id,
  kind: 'column' as const,
  x_mm: x,
  y_mm: y,
  width: tape(300),
  depth: tape(300),
});

/** 4.2 x 5.5 m living, 1.5 x 1.5 m notch at the north-east corner, a column and a beam. */
export function lLiving(): DesignSceneV2 {
  const base = upgradeScene(
    createBlankScene({
      name: 'L living',
      roomType: 'living',
      width: tape(4_200),
      depth: tape(5_500),
      ceilingHeight: tape(2_900),
    }),
  );
  return {
    ...base,
    room: {
      ...base.room,
      shape: 'l_shape',
      notches: [{ corner: 'ne', width: tape(1_500), depth: tape(1_500) }],
      openings: [{ ...door, offset_mm: 1_200 }],
    },
    structure: [
      column('col-1', 150, 3_000),
      {
        id: 'beam-1',
        kind: 'beam',
        axis: 'x',
        offset_mm: 3_500,
        width_mm: 230,
        depth_below: measurement(450, 'photo_estimate'),
      },
    ],
    services: [
      {
        id: 'svc-1',
        kind: 'switch_board',
        wall: 'west',
        position: tape(1_200),
        height_mm: 1_200,
      },
    ],
    objects: [
      { ...objectFromLibrary('sofa-3-seat', 'sofa-1', 750, 2_300), rotation_deg: 270 },
      objectFromLibrary('coffee-table-round', 'table-1', 1_800, 2_300),
    ],
  };
}

/** The golden fixtures: the rectangle (upgraded to v2), the L room, and a v1 scene as stored
 * (the bedroom with an estimated width). */
export const ROOM_GOLDEN_FIXTURES: { name: string; scene: () => DesignScene | DesignSceneV2 }[] = [
  { name: 'rectangle', scene: () => upgradeScene(bedroom()) },
  { name: 'l-room', scene: lLiving },
  { name: 'v1-estimated', scene: () => bedroom('photo_estimate') },
];
