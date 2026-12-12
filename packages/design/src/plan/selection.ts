import type { PlanScene } from '@tatva/contracts';
import type { PlanAnalysis } from './analyse';
import type { PlanCommand } from './commands';
import { nodesCentre, roomWallIds } from './manipulate';

/**
 * The editor's selection (DS-028): a set of plan elements with one primary item (the last one
 * picked). Editor state only, never saved in the plan. Pure helpers, so the canvas, the
 * inspector, the Checks list and the keyboard all change it the same way.
 */
export type SelectionKind =
  | 'room'
  | 'wall'
  | 'opening'
  | 'node'
  | 'annotation'
  | 'dimension'
  /** DS-014. */
  | 'column'
  /** BF-090: a furniture piece (shown and picked only while furniture is switched on). */
  | 'furniture'
  /**
   * AHS-P05.2: one part of a modelled piece, by the stable part id from its part spec (AHS-P03.1).
   * The item's `id` is the piece's id (the `object_id`) and `part_id` names the part, so 2D, which
   * draws pieces only, shows a selected part as its piece.
   */
  | 'part';

export interface SelectionItem {
  readonly kind: SelectionKind;
  /** The element's id; for a `part`, the piece's id (its `object_id`). */
  readonly id: string;
  /** AHS-P05.2: kind `part` only, the part's stable id inside the piece's part spec. */
  readonly part_id?: string;
}

/** AHS-P05.2: the selection item for one part of a modelled piece. */
export function partItem(object_id: string, part_id: string): SelectionItem {
  return { kind: 'part', id: object_id, part_id };
}

/** AHS-P05.2: the piece a selected item stands for (a piece, or a part of it), else null. */
export function pieceOf(item: SelectionItem | null | undefined): string | null {
  return item && (item.kind === 'furniture' || item.kind === 'part') ? item.id : null;
}

export interface SelectionSet {
  readonly items: readonly SelectionItem[];
  /** Index in `items` of the item picked last, or null when empty. */
  readonly primary: number | null;
}

export const EMPTY_SELECTION: SelectionSet = { items: [], primary: null };

/** The gap between an original and its duplicate, which lands to its right (D-DS-041). */
export const DUPLICATE_GAP_MM = 1_000;

const same = (a: SelectionItem, b: SelectionItem) =>
  a.kind === b.kind && a.id === b.id && (a.part_id ?? null) === (b.part_id ?? null);

export function selectOne(item: SelectionItem | null): SelectionSet {
  return item ? { items: [item], primary: 0 } : EMPTY_SELECTION;
}

export function isSelected(set: SelectionSet, item: SelectionItem): boolean {
  return set.items.some((x) => same(x, item));
}

/** Adds items (skipping ones already in); the last item given becomes the primary. */
export function addToSelection(set: SelectionSet, items: readonly SelectionItem[]): SelectionSet {
  if (!items.length) return set;
  const out = [...set.items];
  for (const it of items) if (!out.some((x) => same(x, it))) out.push(it);
  const primary = out.findIndex((x) => same(x, items[items.length - 1]!));
  if (out.length === set.items.length && primary === set.primary) return set;
  return { items: out, primary };
}

/** Adds the item, or takes it out if it is already selected (Shift-click). */
export function toggleSelection(set: SelectionSet, item: SelectionItem): SelectionSet {
  if (!isSelected(set, item)) return addToSelection(set, [item]);
  const items = set.items.filter((x) => !same(x, item));
  return items.length ? { items, primary: items.length - 1 } : EMPTY_SELECTION;
}

export function clearSelection(): SelectionSet {
  return EMPTY_SELECTION;
}

/** The one selected item, when exactly one is selected (the single-item inspector panels). */
export function singleItem(set: SelectionSet): SelectionItem | null {
  return set.items.length === 1 ? set.items[0]! : null;
}

/** A room selects the walls around it for moving (rooms that are not closed add nothing). */
export function expandSelection(
  plan: PlanScene,
  analysis: PlanAnalysis,
  set: SelectionSet,
): SelectionSet {
  const walls = set.items
    .filter((x) => x.kind === 'room')
    .flatMap((x) => roomWallIds(analysis, x.id))
    .filter((id) => plan.walls.some((w) => w.id === id))
    .map((id) => ({ kind: 'wall', id }) as const);
  if (!walls.length) return set;
  const out = addToSelection(set, walls);
  return { items: out.items, primary: set.primary };
}

/** Every node a move of the set carries: selected nodes, the ends of selected walls and the
 * ends of the walls around selected rooms, in plan order. Openings carry no node. */
export function nodesOf(plan: PlanScene, analysis: PlanAnalysis, set: SelectionSet): string[] {
  const full = expandSelection(plan, analysis, set);
  const ids = new Set<string>();
  const walls = new Map(plan.walls.map((w) => [w.id, w]));
  for (const it of full.items) {
    if (it.kind === 'node') ids.add(it.id);
    if (it.kind === 'wall') {
      const w = walls.get(it.id);
      if (w) {
        ids.add(w.a);
        ids.add(w.b);
      }
    }
  }
  return plan.nodes.filter((n) => ids.has(n.id)).map((n) => n.id);
}

/** Drops items that no longer exist (after undo, or a delete); the same object if none did. */
export function pruneSelection(plan: PlanScene, set: SelectionSet): SelectionSet {
  if (!set.items.length) return set;
  const have: Record<SelectionKind, Set<string>> = {
    room: new Set(plan.rooms.map((x) => x.id)),
    wall: new Set(plan.walls.map((x) => x.id)),
    opening: new Set(plan.openings.map((x) => x.id)),
    node: new Set(plan.nodes.map((x) => x.id)),
    annotation: new Set(plan.annotations.map((x) => x.id)),
    dimension: new Set(plan.dimensions.map((x) => x.id)),
    column: new Set(plan.columns.map((x) => x.id)),
    furniture: new Set(plan.furniture.map((x) => x.id)),
    // AHS-P05.2: a part stays while its piece still has that part in its spec.
    part: new Set(
      plan.furniture.flatMap((f) => (f.part_spec?.parts ?? []).map((p) => `${f.id}\u0000${p.id}`)),
    ),
  };
  const key = (x: SelectionItem) => (x.kind === 'part' ? `${x.id}\u0000${x.part_id ?? ''}` : x.id);
  const items = set.items.filter((x) => have[x.kind].has(key(x)));
  if (items.length === set.items.length) return set;
  if (!items.length) return EMPTY_SELECTION;
  const p = set.primary !== null ? set.items[set.primary] : undefined;
  const primary = p ? items.findIndex((x) => same(x, p)) : -1;
  return { items, primary: primary >= 0 ? primary : items.length - 1 };
}

/** A selection of the elements with these ids (a finding's `element_ids`), unknown ids skipped. */
export function selectionFromIds(plan: PlanScene, ids: readonly string[]): SelectionSet {
  const kindOf = new Map<string, SelectionKind>();
  for (const x of plan.rooms) kindOf.set(x.id, 'room');
  for (const x of plan.walls) kindOf.set(x.id, 'wall');
  for (const x of plan.openings) kindOf.set(x.id, 'opening');
  for (const x of plan.annotations) kindOf.set(x.id, 'annotation');
  for (const x of plan.dimensions) kindOf.set(x.id, 'dimension');
  for (const x of plan.columns) kindOf.set(x.id, 'column');
  for (const x of plan.furniture) kindOf.set(x.id, 'furniture');
  const items = ids.flatMap((id) => {
    const kind = kindOf.get(id);
    return kind ? [{ kind, id }] : [];
  });
  return addToSelection(EMPTY_SELECTION, items);
}

/** The elements in `after` that were not in `before` (to select a fresh duplicate). */
export function newElementIds(before: PlanScene, after: PlanScene): SelectionSet {
  const old = new Set([
    ...before.rooms.map((x) => x.id),
    ...before.walls.map((x) => x.id),
    ...before.openings.map((x) => x.id),
  ]);
  return selectionFromIds(
    after,
    [...after.walls, ...after.openings, ...after.rooms]
      .map((x) => x.id)
      .filter((id) => !old.has(id)),
  );
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "3 walls, 1 door" for the multi-select inspector and the hint line. */
export function selectionSummary(plan: PlanScene, set: SelectionSet): string {
  const count = (k: SelectionKind) => set.items.filter((x) => x.kind === k).length;
  const openings = set.items
    .filter((x) => x.kind === 'opening')
    .map((x) => plan.openings.find((o) => o.id === x.id)?.kind ?? 'opening');
  const parts = [
    [count('room'), 'room', 'rooms'],
    [count('wall'), 'wall', 'walls'],
    [openings.filter((k) => k === 'door').length, 'door', 'doors'],
    [openings.filter((k) => k === 'window').length, 'window', 'windows'],
    [openings.filter((k) => k === 'opening').length, 'opening', 'openings'],
    [count('node'), 'corner', 'corners'],
    [count('annotation'), 'note', 'notes'],
    [count('dimension'), 'dimension', 'dimensions'],
    [count('column'), 'column', 'columns'],
    [count('furniture'), 'piece of furniture', 'pieces of furniture'],
    [count('part'), 'part', 'parts'],
  ] as const;
  const text = parts
    .filter(([n]) => n > 0)
    .map(([n, one, many]) => plural(n, one, many))
    .join(', ');
  return text || 'Nothing selected';
}

/**
 * Removing the set as one command list (one undo step): openings, then room labels, then walls
 * (a wall takes its openings with it, as `remove_wall` always has). A selected corner removes the
 * walls that meet there. Rooms whose walls go become "not closed" findings, as before.
 */
export function deleteCommands(plan: PlanScene, set: SelectionSet): PlanCommand[] {
  const ids = (k: SelectionKind) => new Set(set.items.filter((x) => x.kind === k).map((x) => x.id));
  const nodes = ids('node');
  const walls = ids('wall');
  for (const w of plan.walls) if (nodes.has(w.a) || nodes.has(w.b)) walls.add(w.id);
  const openings = ids('opening');
  const rooms = ids('room');
  const notes = ids('annotation');
  const dims = ids('dimension');
  const cols = ids('column');
  const pieces = ids('furniture');
  return [
    // BF-090: locked pieces stay (the engine would refuse them).
    ...plan.furniture
      .filter((x) => pieces.has(x.id) && !x.locked)
      .map((x): PlanCommand => ({ type: 'remove_furniture', id: x.id })),
    ...plan.columns
      .filter((x) => cols.has(x.id))
      .map((x): PlanCommand => ({ type: 'remove_column', id: x.id })),
    // DS-029: notes and dimensions go first, so nothing below leaves them pointing at nothing.
    ...plan.annotations
      .filter((x) => notes.has(x.id))
      .map((x): PlanCommand => ({ type: 'remove_annotation', id: x.id })),
    ...plan.dimensions
      .filter((x) => dims.has(x.id))
      .map((x): PlanCommand => ({ type: 'remove_dimension', id: x.id })),
    ...plan.openings
      .filter((o) => openings.has(o.id) && !walls.has(o.wall_id))
      .map((o): PlanCommand => ({ type: 'remove_opening', id: o.id })),
    ...plan.rooms
      .filter((x) => rooms.has(x.id))
      .map((x): PlanCommand => ({ type: 'remove_room', id: x.id })),
    ...plan.walls
      .filter((w) => walls.has(w.id))
      .map((w): PlanCommand => ({ type: 'remove_wall', id: w.id })),
  ];
}

/** The command that moves the set: one selected room drags as a room (`move_room`); anything
 * else moves its nodes (`move_elements`). Null when the set carries no node (openings only). */
export function moveSelectionCommand(
  plan: PlanScene,
  analysis: PlanAnalysis,
  set: SelectionSet,
  dx: number,
  dy: number,
): PlanCommand | null {
  const one = singleItem(set);
  // BF-090: one selected piece moves by the step (arrow keys).
  if (one?.kind === 'furniture')
    return { type: 'move_furniture', id: one.id, by: { dx_mm: dx, dy_mm: dy } };
  if (one?.kind === 'room') return { type: 'move_room', id: one.id, dx_mm: dx, dy_mm: dy };
  const node_ids = nodesOf(plan, analysis, set);
  return node_ids.length ? { type: 'move_elements', node_ids, dx_mm: dx, dy_mm: dy } : null;
}

/** Quarter turns of the set about the middle of its bounding box. */
export function rotateSelectionCommand(
  plan: PlanScene,
  analysis: PlanAnalysis,
  set: SelectionSet,
  quarterTurns: number,
): PlanCommand | null {
  // BF-090: one selected piece turns a quarter about its centre.
  const one = singleItem(set);
  if (one?.kind === 'furniture') {
    const f = plan.furniture.find((x) => x.id === one.id);
    if (!f) return null;
    const r = (((Math.round(f.rotation_deg / 90) + quarterTurns) % 4) + 4) % 4;
    return { type: 'rotate_furniture', id: f.id, rotation_deg: (r * 90) as 0 | 90 | 180 | 270 };
  }
  const node_ids = nodesOf(plan, analysis, set);
  if (!node_ids.length) return null;
  return {
    type: 'rotate_elements',
    node_ids,
    quarter_turns: quarterTurns,
    centre: nodesCentre(plan, node_ids),
  };
}

/** Duplicates the walls and rooms selected; the copy lands to the right of the original, one
 * selection width plus `DUPLICATE_GAP_MM` along, so no copied wall crosses an original. */
export function duplicateSelectionCommand(
  plan: PlanScene,
  analysis: PlanAnalysis,
  set: SelectionSet,
): PlanCommand | null {
  const ids = set.items.filter((x) => x.kind === 'wall' || x.kind === 'room').map((x) => x.id);
  if (!ids.length) return null;
  const nodes = new Set(nodesOf(plan, analysis, set));
  const xs = plan.nodes.filter((n) => nodes.has(n.id)).map((n) => n.x_mm);
  const width = xs.length ? Math.max(...xs) - Math.min(...xs) : 0;
  return { type: 'duplicate_elements', ids, dx_mm: width + DUPLICATE_GAP_MM, dy_mm: 0 };
}
