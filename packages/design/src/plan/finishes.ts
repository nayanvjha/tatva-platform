import type {
  CatalogueFinish,
  LibraryMaterial,
  PlanRoomFinishes,
  PlanScene,
} from '@tatva/contracts';
import { SIMPLE_FINISHES_PER_SURFACE } from '@tatva/contracts';
import { DEMO_MATERIALS } from '../library';
import type { PlanCommand } from './commands';
import { PLAN_MATERIALS } from './india';

/**
 * DS-033 run by BF-092 (D-DS-312): one finish model for the room designer and the plan. Every id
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
  /** Scenario 2 W0.06: the catalogue family and tone, so the code list equals `catalogue_finishes`. */
  family: LibraryMaterial['family'];
  tone: LibraryMaterial['tone'];
  /** True for a demo template (colour only); false once a maker has confirmed the finish. */
  demo: boolean;
}

/** The plan's own finishes that the room designer's list does not hold (migration 0051 rows). */
const PLAN_ONLY_FAMILY: Record<string, Pick<FinishInfo, 'family' | 'tone'>> = {
  'tile-vitrified-ivory': { family: 'tile', tone: 'light' },
  'kota-stone': { family: 'stone', tone: 'medium' },
  'paint-terracotta': { family: 'paint', tone: 'medium' },
};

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
      family: m.family,
      tone: m.tone,
      demo: true,
    });
  // The plan's own labels and swatches win for the ids both lists hold (the plan shows them).
  for (const p of PLAN_MATERIALS) {
    const had = out.get(p.id);
    const surfaces: FinishSurfaceKey[] = p.surface === 'floor' ? ['floor'] : ['wall', 'ceiling'];
    const kind = had ?? PLAN_ONLY_FAMILY[p.id];
    if (!kind) throw new Error(`plan finish ${p.id} has no family`);
    out.set(p.id, {
      id: p.id,
      label: p.label,
      hex: p.hex,
      surfaces: had ? [...new Set([...surfaces, ...had.surfaces])] : surfaces,
      family: kind.family,
      tone: kind.tone,
      demo: true,
    });
  }
  return [...out.values()];
}

/** Every demo and plan finish, from code. */
export const CODE_FINISHES: readonly FinishInfo[] = codeFinishes();

/**
 * Scenario 2 W0.06 (AS-3): plan finishes read `catalogue_finishes` by slug (`GET /catalogue/finishes`).
 * The catalogue row gives the swatch, surfaces, family and tone; a slug the code list also holds
 * keeps the code label, so nothing on screen changes while the seed equals `CODE_FINISHES` (the
 * equality test). A slug only the catalogue holds is added with its own label. `CODE_FINISHES`
 * stays the fallback when the catalogue cannot be read.
 */
export function finishesFromCatalogue(
  rows: readonly Pick<
    CatalogueFinish,
    'slug' | 'label' | 'swatch_hex' | 'surfaces' | 'family' | 'tone' | 'verification'
  >[],
): FinishInfo[] {
  const fromRows: FinishInfo[] = rows.map((r) => ({
    id: r.slug,
    label: CODE_FINISHES.find((c) => c.id === r.slug)?.label ?? r.label,
    hex: r.swatch_hex,
    surfaces: r.surfaces,
    family: r.family,
    tone: r.tone,
    demo: r.verification === 'demo_template',
  }));
  // An id a stored plan holds still resolves when the catalogue lacks it (the seed check lists it).
  const missing = CODE_FINISHES.filter((c) => !fromRows.some((f) => f.id === c.id));
  return [...fromRows, ...missing];
}

/**
 * Scenario 2 W0.06: the slugs that differ between the catalogue and the code list, for the finishes
 * seed check: missing from either side, or with a different family, tone, swatch or surfaces.
 */
export function finishSeedDrift(
  rows: readonly Pick<CatalogueFinish, 'slug' | 'swatch_hex' | 'surfaces' | 'family' | 'tone'>[],
  code: readonly FinishInfo[] = CODE_FINISHES,
): { missing_in_catalogue: string[]; missing_in_code: string[]; different: string[] } {
  const bySlug = new Map(rows.map((r) => [r.slug, r]));
  const same = (f: FinishInfo, r: (typeof rows)[number]) =>
    f.family === r.family &&
    f.tone === r.tone &&
    f.hex === r.swatch_hex &&
    [...f.surfaces].sort().join() === [...r.surfaces].sort().join();
  return {
    missing_in_catalogue: code.filter((f) => !bySlug.has(f.id)).map((f) => f.id),
    missing_in_code: rows.filter((r) => !code.some((f) => f.id === r.slug)).map((r) => r.slug),
    different: code.filter((f) => bySlug.has(f.id) && !same(f, bySlug.get(f.id)!)).map((f) => f.id),
  };
}

/** The finish with this id, or undefined (an unknown id keeps rendering the plan default). */
export function finishById(
  id: string | null | undefined,
  list: readonly FinishInfo[] = CODE_FINISHES,
): FinishInfo | undefined {
  return id ? list.find((f) => f.id === id) : undefined;
}

/**
 * The finishes Simple mode offers for a surface: those the plan engine accepts for it
 * (`PLAN_MATERIALS`, the list `set_room_finish` checks), at most eight (BF-092, D-BF-0923). Since
 * Scenario 2 W0.06 the swatch and label come from `list` (the catalogue finishes, AS-3), with the
 * code list as the fallback.
 */
export function simpleFinishes(
  surface: 'floor' | 'wall',
  list: readonly FinishInfo[] = CODE_FINISHES,
): FinishInfo[] {
  return PLAN_MATERIALS.filter((m) => m.surface === surface)
    .map((m) => finishById(m.id, list) ?? finishById(m.id)!)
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
