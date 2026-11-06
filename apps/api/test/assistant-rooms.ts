import type { DesignScene, DesignSceneAny, Opening, SceneObject } from '@tatva/contracts';
import { createBlankScene, measurement, objectFromLibrary, upgradeScene } from '@tatva/design';

/**
 * Rooms for the design assistant e2e and eval (TB9.2). Every length is a tape reading on site, so
 * the engine's numbers are the only numbers a reply may repeat. Names are what
 * `ai/eval/design-assistant-v1.json` refers to.
 */

const tape = (mm: number) => measurement(mm, 'tape', { onSite: true });

const door = (over: Partial<Opening> = {}): Opening => ({
  id: 'door-1',
  kind: 'door',
  wall: 'south',
  offset_mm: 2_300,
  width: tape(900),
  height_mm: 2_100,
  sill_mm: 0,
  swing: 'in_right',
  ...over,
});
const windowOn = (over: Partial<Opening> = {}): Opening => ({
  id: 'window-1',
  kind: 'window',
  wall: 'north',
  offset_mm: 1_000,
  width: tape(1_500),
  height_mm: 1_200,
  sill_mm: 900,
  swing: null,
  ...over,
});

function room(
  w: number,
  d: number,
  openings: Opening[],
  roomType: 'master_bedroom' | 'bedroom' | 'kids_bedroom' | 'living' = 'master_bedroom',
  objects: SceneObject[] = [],
): DesignScene {
  const scene = createBlankScene({
    name: 'Room',
    roomType,
    width: tape(w),
    depth: tape(d),
    ceilingHeight: tape(2_900),
  });
  return { ...scene, room: { ...scene.room, openings }, objects };
}

export const ASSISTANT_ROOMS = {
  /** 3,600 by 4,200 master bedroom with a door and a window: a queen bed and a wardrobe fit. */
  bedroom_3600: () => room(3_600, 4_200, [door(), windowOn()]),
  /** The same room with a queen bed and a wardrobe placed (for the AC-05 check). */
  bedroom_furnished: () =>
    room(3_600, 4_200, [door(), windowOn()], 'master_bedroom', [
      objectFromLibrary('bed-queen-panel', 'bed-1', 1_800, 2_000),
      objectFromLibrary('wardrobe-hinged-3', 'wardrobe-1', 1_000, 3_900),
    ]),
  /** 2,400 by 3,000: no king bed with its side strips. */
  small_bedroom: () =>
    room(2_400, 3_000, [
      door({ offset_mm: 1_300 }),
      windowOn({ offset_mm: 500, width: tape(1_000) }),
    ]),
  /** 2,400 by 2,600: no queen bed either. */
  tiny_bedroom: () =>
    room(
      2_400,
      2_600,
      [door({ offset_mm: 1_300 }), windowOn({ offset_mm: 500, width: tape(1_000) })],
      'kids_bedroom',
    ),
  /** 3,000 by 3,000: a king bed misses by a little. */
  square_bedroom: () =>
    room(3_000, 3_000, [door({ offset_mm: 1_800 }), windowOn({ offset_mm: 800 })]),
  /** 2,400 by 2,400 with openings on every wall: no clear run for a desk and a wardrobe. */
  tight_bedroom: () =>
    room(2_400, 2_400, [
      door({ offset_mm: 750 }),
      windowOn({ offset_mm: 800, width: tape(800) }),
      windowOn({ id: 'window-2', wall: 'east', offset_mm: 600, width: tape(1_200) }),
      windowOn({ id: 'window-3', wall: 'west', offset_mm: 600, width: tape(1_200) }),
    ]),
  /** A dresser in the door swing. */
  dresser_at_door: () =>
    room(3_600, 4_200, [door(), windowOn()], 'master_bedroom', [
      {
        ...objectFromLibrary('dresser-4-drawer', 'dresser-1', 2_750, 4_200 - 225),
        rotation_deg: 180,
      },
    ]),
  /** A wardrobe standing in front of the window, above its sill. */
  wardrobe_at_window: () =>
    room(3_600, 4_200, [door(), windowOn()], 'master_bedroom', [
      objectFromLibrary('wardrobe-hinged-3', 'wardrobe-1', 1_750, 300),
    ]),
  /** A v2 living room with no switch board drawn. */
  living_v2: (): DesignSceneAny =>
    upgradeScene(room(4_200, 5_500, [door({ offset_mm: 300 })], 'living')),
} as const;

export type AssistantRoomName = keyof typeof ASSISTANT_ROOMS;
