import type { PlanLayer, PlanLayerSystemKey, PlanScene } from '@tatva/contracts';
import { PlanCommandError } from './errors';
import { SYSTEM_LAYER_NAME } from './model';

/**
 * Drawing layers (DS-029), the `plan-2` system layers DS-006 defined: walls (with their corners
 * and, since DS-014, columns),
 * doors and windows, rooms, stairs, furniture, notes, dimensions and the plan image.
 *
 * - `set_layer` shows, hides, locks or unlocks one layer. It is stored in the plan and is one undo
 *   step (D-DS-084).
 * - A hidden layer is not drawn and not hit-tested (`hitLayers`). Checks still run on everything.
 * - A locked layer is drawn but nothing on it can be added, changed or removed: every command is
 *   checked after it runs (`lockedLayerChange`), so the engine refuses it whatever asked for it,
 *   with "The walls layer is locked." Changes the engine makes as a consequence (a room label
 *   re-centred, a dimension left at a removed corner's last position) are not refused.
 */

export type LayerCommand = {
  type: 'set_layer';
  /** A system key (`walls`, `annotations` and so on) or a layer id. */
  layer: string;
  visible?: boolean;
  locked?: boolean;
};

/** The order the layers panel lists them in. */
export const LAYER_ORDER: readonly PlanLayerSystemKey[] = [
  'walls',
  'openings',
  'rooms',
  'furniture',
  'stairs',
  'annotations',
  'dimensions',
  'underlay',
];

export function findLayer(plan: Pick<PlanScene, 'layers'>, layer: string): PlanLayer | undefined {
  return plan.layers.find((l) => l.system_key === layer) ?? plan.layers.find((l) => l.id === layer);
}

/** A system layer's state; a plan without it (never valid) reads as shown and unlocked. */
export function layerState(
  plan: Pick<PlanScene, 'layers'>,
  key: PlanLayerSystemKey,
): { visible: boolean; locked: boolean; name: string } {
  const l = plan.layers.find((x) => x.system_key === key);
  return {
    visible: l?.visible ?? true,
    locked: l?.locked ?? false,
    name: l?.name ?? SYSTEM_LAYER_NAME[key],
  };
}

export const isLayerVisible = (plan: Pick<PlanScene, 'layers'>, key: PlanLayerSystemKey) =>
  layerState(plan, key).visible;

export const isLayerLocked = (plan: Pick<PlanScene, 'layers'>, key: PlanLayerSystemKey) =>
  layerState(plan, key).locked;

/** "The walls layer is locked." */
export function lockedMessage(name: string): string {
  return `The ${name.toLowerCase()} layer is locked.`;
}

/** Which system layers can be picked on the canvas: shown and not locked. */
export function hitLayers(plan: Pick<PlanScene, 'layers'>): Record<PlanLayerSystemKey, boolean> {
  const out = {} as Record<PlanLayerSystemKey, boolean>;
  for (const k of LAYER_ORDER) {
    const s = layerState(plan, k);
    out[k] = s.visible && !s.locked;
  }
  return out;
}

/** Items a hit test found, less those on layers that cannot be picked. */
export function hittable<T extends { kind: string }>(
  plan: Pick<PlanScene, 'layers'>,
  items: readonly T[],
): T[] {
  const ok = hitLayers(plan);
  return items.filter((it) => {
    const key = SELECTION_LAYER[it.kind];
    return key ? ok[key] : true;
  });
}

/** The system layer of each selectable kind. */
export const SELECTION_LAYER: Record<string, PlanLayerSystemKey | undefined> = {
  wall: 'walls',
  node: 'walls',
  column: 'walls',
  opening: 'openings',
  room: 'rooms',
  annotation: 'annotations',
  dimension: 'dimensions',
  furniture: 'furniture',
  /** AHS-P05.2: a part is on its piece's layer. */
  part: 'furniture',
};

/** The system layer an element id is on (its own `layer_id` aside), or null if unknown. */
export function layerOfId(plan: PlanScene, id: string): PlanLayerSystemKey | null {
  if (
    plan.walls.some((x) => x.id === id) ||
    plan.nodes.some((x) => x.id === id) ||
    plan.columns.some((x) => x.id === id)
  )
    return 'walls';
  if (plan.openings.some((x) => x.id === id)) return 'openings';
  if (plan.rooms.some((x) => x.id === id)) return 'rooms';
  if (plan.annotations.some((x) => x.id === id)) return 'annotations';
  if (plan.dimensions.some((x) => x.id === id)) return 'dimensions';
  if (plan.furniture.some((x) => x.id === id)) return 'furniture';
  if (plan.stairs.some((x) => x.id === id)) return 'stairs';
  return null;
}

export function applyLayerCommand(plan: PlanScene, c: LayerCommand): PlanScene {
  const l = findLayer(plan, c.layer);
  if (!l) throw new PlanCommandError(`No layer ${c.layer}.`);
  if (c.visible === undefined && c.locked === undefined) return plan;
  const next: PlanLayer = {
    ...l,
    ...(c.visible !== undefined ? { visible: c.visible } : {}),
    ...(c.locked !== undefined ? { locked: c.locked } : {}),
  };
  if (next.visible === l.visible && next.locked === l.locked) return plan;
  return { ...plan, layers: plan.layers.map((x) => (x.id === l.id ? next : x)) };
}

// ---------------------------------------------------------------------------------------------
// Lock enforcement.

const sameList = <T>(a: readonly T[], b: readonly T[]) =>
  a === b ||
  (a.length === b.length &&
    a.every((x, i) => x === b[i] || JSON.stringify(x) === JSON.stringify(b[i])));

/** Elements with a `layer_id` (null: their system layer) that changed, by layer id. */
function changedLayerIds<T extends { id: string; layer_id: string | null }>(
  before: readonly T[],
  after: readonly T[],
  systemId: string | undefined,
): Set<string> {
  const out = new Set<string>();
  if (before === after) return out;
  const old = new Map(before.map((x) => [x.id, x]));
  const now = new Map(after.map((x) => [x.id, x]));
  const layerOf = (x: T) => x.layer_id ?? systemId ?? '';
  for (const x of after) {
    const o = old.get(x.id);
    if (!o) out.add(layerOf(x));
    else if (o !== x && JSON.stringify(o) !== JSON.stringify(x)) {
      out.add(layerOf(o));
      out.add(layerOf(x));
    }
  }
  for (const x of before) if (!now.has(x.id)) out.add(layerOf(x));
  return out;
}

/**
 * The name of a locked layer the change from `before` to `after` touched, or null. Lock states
 * are read from `before`, so the change that locks a layer is never refused by it.
 */
export function lockedLayerChange(before: PlanScene, after: PlanScene): string | null {
  const locked = before.layers.filter((l) => l.locked);
  if (!locked.length) return null;
  const sys = (k: PlanLayerSystemKey) => before.layers.find((l) => l.system_key === k);
  const isLocked = (k: PlanLayerSystemKey) => sys(k)?.locked === true;
  if (
    isLocked('walls') &&
    (!sameList(before.nodes, after.nodes) ||
      !sameList(before.walls, after.walls) ||
      !sameList(before.columns, after.columns))
  )
    return sys('walls')!.name;
  if (isLocked('openings') && !sameList(before.openings, after.openings))
    return sys('openings')!.name;
  if (isLocked('rooms') && !sameList(before.rooms, after.rooms)) return sys('rooms')!.name;
  if (isLocked('stairs') && !sameList(before.stairs, after.stairs)) return sys('stairs')!.name;
  if (
    isLocked('underlay') &&
    !sameList(
      before.levels.map((l) => l.underlay),
      after.levels.map((l) => l.underlay),
    )
  )
    return sys('underlay')!.name;
  const lockedIds = new Map(locked.map((l) => [l.id, l.name]));
  for (const ids of [
    changedLayerIds(before.annotations, after.annotations, sys('annotations')?.id),
    changedLayerIds(before.dimensions, after.dimensions, sys('dimensions')?.id),
    changedLayerIds(before.furniture, after.furniture, sys('furniture')?.id),
  ]) {
    for (const id of ids) {
      const name = lockedIds.get(id);
      if (name) return name;
    }
  }
  return null;
}

/** Throws "The walls layer is locked." when the change touched a locked layer. */
export function assertUnlocked(before: PlanScene, after: PlanScene): void {
  const name = lockedLayerChange(before, after);
  if (name) throw new PlanCommandError(lockedMessage(name));
}
