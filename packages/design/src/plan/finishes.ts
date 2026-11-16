import type { PlanRoomFinishes, PlanScene } from '@tatva/contracts';
import { SIMPLE_FINISHES_PER_SURFACE } from '@tatva/contracts';
import { DEMO_MATERIALS } from '../library';
import type { PlanCommand } from './commands';
import { PLAN_MATERIALS } from './india';

/**
 * DS-033 run by BF-092 (D-DS-309): one finish model for the room designer and the plan. Every id
 * the room designer stores (`DEMO_MATERIALS`) and every id the plan stores (`PLAN_MATERIALS`)
 * resolves through `finishById`; `libraryMaterial` and `planMaterial` keep returning what they
 * returned. Surfaces follow migration 0051 (floor for tiles, stone and wood floors; wall and
 * ceiling for paints and gypsum; furniture for woods, veneers, laminates, fabrics and metal).
 * All are demo finishes, colour only, until a licensed texture is attached in the catalogue.
 */
export type FinishSurfaceKey = 'floor' | 'wall' | 'ceiling' | 'furniture';

export interface FinishInfo {
  id: string;
  label: string;
  /** The swatch colour, drawn from data (never a CSS colour literal). */
  hex: string;
  surfaces: readonly FinishSurfaceKey[];
  demo: true;
}

const DEMO_SURFACES: Record<string, readonly FinishSurfaceKey[]> = {
  'marble-white': ['floor'],
  'tile-terracotta': ['floor'],
  'oak-natural': ['floor', 'furniture'],
  'paint-ivory': ['wall', 'ceiling'],
  'paint-olive': ['wall', 'ceiling'],
  'gypsum-white': ['wall', 'ceiling'],
};

function codeFinishes(): FinishInfo[] {
  const out = new Map<string, FinishInfo>();
  for (const m of DEMO_MATERIALS)
    out.set(m.id, {
      id: m.id,
      label: m.label,
      hex: m.swatch_hex,
      surfaces: DEMO_SURFACES[m.id] ?? ['furniture'],
      demo: true,
    });
  // The plan's own labels and swatches win for the ids both lists hold (the plan shows them).
  for (const p of PLAN_MATERIALS) {
    const had = out.get(p.id);
    const surfaces: FinishSurfaceKey[] = p.surface === 'floor' ? ['floor'] : ['wall', 'ceiling'];
    out.set(p.id, {
      id: p.id,
      label: p.label,
      hex: p.hex,
      surfaces: had ? [...new Set([...surfaces, ...had.surfaces])] : surfaces,
      demo: true,
    });
  }
  return [...out.values()];
}

/** Every demo and plan finish, from code. */
export const CODE_FINISHES: readonly FinishInfo[] = codeFinishes();

/** The finish with this id, or undefined (an unknown id keeps rendering the plan default). */
export function finishById(
  id: string | null | undefined,
  list: readonly FinishInfo[] = CODE_FINISHES,
): FinishInfo | undefined {
  return id ? list.find((f) => f.id === id) : undefined;
}

/**
 * The finishes Simple mode offers for a surface: those the plan engine accepts for it
 * (`PLAN_MATERIALS`, the list `set_room_finish` checks), at most eight (BF-092, D-BF-0923).
 */
export function simpleFinishes(surface: 'floor' | 'wall'): FinishInfo[] {
  return PLAN_MATERIALS.filter((m) => m.surface === surface)
    .map((m) => finishById(m.id)!)
    .slice(0, SIMPLE_FINISHES_PER_SURFACE);
}

/** The colour a room's surface shows: its own finish, else the plan's style, else `fallback`. */
export function roomFinishHex(
  plan: Pick<PlanScene, 'style' | 'rooms'>,
  roomId: string,
  surface: 'floor' | 'wall',
  fallback: string,
): string {
  const room = plan.rooms.find((r) => r.id === roomId);
  const own = room?.finishes?.[surface] ?? null;
  return finishById(own ?? plan.style[surface])?.hex ?? fallback;
}

/** DS-033 task 8: one room's finish on one surface, one undo step. Geometry never moves. */
export function setRoomFinishCommands(
  roomId: string,
  surface: keyof PlanRoomFinishes,
  finishId: string,
): PlanCommand[] {
  return [{ type: 'update_room', id: roomId, finishes: { [surface]: finishId } }];
}

/** DS-033 task 8: every room (on a level, or all) the same finish, one batch, one undo step. */
export function setAllRoomsFinishCommands(
  plan: Pick<PlanScene, 'rooms'>,
  surface: keyof PlanRoomFinishes,
  finishId: string,
  levelId?: string,
): PlanCommand[] {
  return plan.rooms
    .filter((r) => !levelId || r.level_id === levelId)
    .map((r) => ({ type: 'update_room' as const, id: r.id, finishes: { [surface]: finishId } }));
}
