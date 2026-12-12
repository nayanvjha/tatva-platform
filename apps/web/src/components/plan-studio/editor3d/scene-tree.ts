import type { PlanScene } from '@tatva/contracts';
import {
  type PlanAnalysis,
  partDisplayName,
  partPlanBoxes,
  roomAt,
  type SelectionItem,
  type SelectionSet,
  selectionSummary,
} from '@tatva/design';

/**
 * AHS-P05.2 (doc 23 sections 4.3 and 5.6): the scene hierarchy of the 3D editor, as pure data so
 * the tree, its keyboard and its search are tested without a browser. Levels, then the open
 * level's rooms, the pieces standing in each room and the parts of a modelled piece. Everything
 * comes from the plan (PlanScene is the one source); nothing is read from the 3D scene.
 */
export type SceneNodeKind = 'level' | 'room' | 'loose' | 'furniture' | 'part';

export interface SceneNode {
  /** Unique in the tree: `level:<id>`, `room:<id>`, `loose:<level>`, `furniture:<id>`, `part:<id>:<part>`. */
  readonly key: string;
  readonly kind: SceneNodeKind;
  readonly label: string;
  /** What selecting the row selects (null: a level or the "Not in a room" group). */
  readonly item: SelectionItem | null;
  /** The piece a furniture or part row belongs to (for hide and lock). */
  readonly pieceId: string | null;
  /** Level rows: the level's id (another level's row opens that floor). */
  readonly levelId: string | null;
  readonly children: readonly SceneNode[];
}

export const TREE_COPY = {
  label: 'Scene',
  search: 'Find in the scene',
  noMatch: 'Nothing in the scene matches.',
  loose: 'Not in a room',
  selected: 'Selected',
  hidden: 'Hidden in view',
  locked: 'Locked',
  hide: 'Hide in view',
  show: 'Show in view',
  lock: 'Lock',
  unlock: 'Unlock',
  hideHint: 'Hidden pieces are still checked.',
  rowHelp: 'Arrow keys move, Enter selects, Shift and Enter adds, H hides, L locks.',
  otherFloor: 'Open this floor',
  inRoom: 'In this room',
  inRoomEmpty: 'Nothing is placed in this room yet.',
  inRoomPick: 'Select a room or a piece to see what is in that room.',
} as const;

const mm = (n: number) => String(Math.round(n));
const sizeWords = (w: number, d: number, h: number) =>
  `${mm(w)} by ${mm(d)} by ${mm(h)} millimetres`;

/** The parts of one piece as nested nodes (parents first, as the part spec orders them). */
function partNodes(f: PlanScene['furniture'][number]): SceneNode[] {
  const parts = f.part_spec?.parts ?? [];
  const byParent = new Map<string | null, typeof parts>();
  for (const p of parts) {
    const k = p.parent ?? null;
    byParent.set(k, [...(byParent.get(k) ?? []), p]);
  }
  const build = (parent: string | null, depth: number): SceneNode[] =>
    depth > parts.length
      ? []
      : (byParent.get(parent) ?? []).map((p) => ({
          key: `part:${f.id}:${p.id}`,
          kind: 'part' as const,
          label: partDisplayName(p.id),
          item: { kind: 'part', id: f.id, part_id: p.id },
          pieceId: f.id,
          levelId: null,
          children: build(p.id, depth + 1),
        }));
  return build(null, 0);
}

/**
 * The tree for the floor open in the editor (`plan` is that floor, `doc` the whole home). Other
 * floors are listed as rows that open them. Pieces are listed only while furniture is shown.
 */
export function buildSceneTree(
  doc: PlanScene,
  plan: PlanScene,
  analysis: PlanAnalysis,
  activeLevel: string,
  furniture: boolean,
): SceneNode[] {
  const pieces = furniture ? plan.furniture.filter((f) => f.level_id === activeLevel) : [];
  const inRoom = new Map<string, SceneNode[]>();
  const loose: SceneNode[] = [];
  for (const f of pieces) {
    const node: SceneNode = {
      key: `furniture:${f.id}`,
      kind: 'furniture',
      label: f.item.label || 'Piece',
      item: { kind: 'furniture', id: f.id },
      pieceId: f.id,
      levelId: null,
      children: partNodes(f),
    };
    const room = roomAt(analysis, { x: f.x_mm, y: f.y_mm })?.room.id;
    if (room) inRoom.set(room, [...(inRoom.get(room) ?? []), node]);
    else loose.push(node);
  }
  const rooms: SceneNode[] = analysis.rooms.map((r) => ({
    key: `room:${r.room.id}`,
    kind: 'room',
    label: r.room.name || 'Room',
    item: { kind: 'room', id: r.room.id },
    pieceId: null,
    levelId: null,
    children: inRoom.get(r.room.id) ?? [],
  }));
  if (loose.length)
    rooms.push({
      key: `loose:${activeLevel}`,
      kind: 'loose',
      label: TREE_COPY.loose,
      item: null,
      pieceId: null,
      levelId: null,
      children: loose,
    });
  return doc.levels.map((l) => ({
    key: `level:${l.id}`,
    kind: 'level',
    label: l.name,
    item: null,
    pieceId: null,
    levelId: l.id,
    children: l.id === activeLevel ? rooms : [],
  }));
}

/** One visible row of the tree. */
export interface SceneRow {
  readonly node: SceneNode;
  /** 1 for the top rows (`aria-level`). */
  readonly level: number;
  readonly parent: string | null;
  readonly expanded: boolean | null;
}

const matches = (n: SceneNode, q: string): boolean =>
  n.label.toLowerCase().includes(q) || n.children.some((c) => matches(c, q));

/**
 * The rows shown, in order. Without a search a row's children show when it is expanded; with a
 * search every row that matches, or holds a match, shows, opened.
 */
export function visibleRows(
  tree: readonly SceneNode[],
  expanded: ReadonlySet<string>,
  query = '',
): SceneRow[] {
  const q = query.trim().toLowerCase();
  const out: SceneRow[] = [];
  const walk = (nodes: readonly SceneNode[], level: number, parent: string | null) => {
    for (const n of nodes) {
      if (q && !matches(n, q)) continue;
      const open = n.children.length ? (q ? true : expanded.has(n.key)) : null;
      out.push({ node: n, level, parent, expanded: open });
      if (open) walk(n.children, level + 1, n.key);
    }
  };
  walk(tree, 1, null);
  return out;
}

/** Every key with children, for opening the tree the first time (levels and rooms). */
export function defaultExpanded(tree: readonly SceneNode[]): Set<string> {
  const out = new Set<string>();
  for (const l of tree) {
    if (l.children.length) out.add(l.key);
    for (const r of l.children) if (r.children.length) out.add(r.key);
  }
  return out;
}

/** What a key press on the focused row does (the WAI-ARIA tree pattern). */
export type TreeAction =
  | { type: 'focus'; key: string }
  | { type: 'expand'; key: string }
  | { type: 'collapse'; key: string }
  | { type: 'activate'; key: string; add: boolean }
  | { type: 'hide'; key: string }
  | { type: 'lock'; key: string }
  | null;

export function treeKey(
  rows: readonly SceneRow[],
  focus: string | null,
  key: string,
  shift = false,
): TreeAction {
  if (!rows.length) return null;
  const i = Math.max(
    0,
    rows.findIndex((r) => r.node.key === focus),
  );
  const row = rows[i]!;
  switch (key) {
    case 'ArrowDown':
      return { type: 'focus', key: rows[Math.min(rows.length - 1, i + 1)]!.node.key };
    case 'ArrowUp':
      return { type: 'focus', key: rows[Math.max(0, i - 1)]!.node.key };
    case 'Home':
      return { type: 'focus', key: rows[0]!.node.key };
    case 'End':
      return { type: 'focus', key: rows[rows.length - 1]!.node.key };
    case 'ArrowRight':
      if (row.expanded === false) return { type: 'expand', key: row.node.key };
      if (row.expanded === true) return { type: 'focus', key: rows[i + 1]!.node.key };
      return null;
    case 'ArrowLeft':
      if (row.expanded === true) return { type: 'collapse', key: row.node.key };
      return row.parent ? { type: 'focus', key: row.parent } : null;
    case 'Enter':
    case ' ':
      return { type: 'activate', key: row.node.key, add: shift };
    case 'h':
    case 'H':
      return row.node.pieceId && row.node.kind === 'furniture'
        ? { type: 'hide', key: row.node.key }
        : null;
    case 'l':
    case 'L':
      return row.node.pieceId && row.node.kind === 'furniture'
        ? { type: 'lock', key: row.node.key }
        : null;
    default:
      return null;
  }
}

/** True when the row's item is in the selection. */
export function rowSelected(node: SceneNode, set: SelectionSet): boolean {
  const it = node.item;
  if (!it) return false;
  return set.items.some(
    (x) => x.kind === it.kind && x.id === it.id && (x.part_id ?? null) === (it.part_id ?? null),
  );
}

/**
 * The selection in words for the canvas's name and the live region, with sizes from the plan
 * (doc 23: "Wardrobe selected, 1800 by 600 by 2100 millimetres"). Null when nothing is selected.
 */
export function selectionWords(plan: PlanScene, set: SelectionSet): string | null {
  if (!set.items.length) return null;
  if (set.items.length > 1) return `${selectionSummary(plan, set)} selected`;
  const it = set.items[0]!;
  if (it.kind === 'furniture' || it.kind === 'part') {
    const f = plan.furniture.find((x) => x.id === it.id);
    if (!f) return null;
    const name = f.item.label || 'Piece';
    if (it.kind === 'furniture')
      return `${name} selected, ${sizeWords(f.size.width_mm, f.size.depth_mm, f.size.height_mm)}`;
    const b = partPlanBoxes(f).find((x) => x.part_id === it.part_id);
    const part = partDisplayName(it.part_id ?? '');
    return b
      ? `${part} of ${name} selected, ${sizeWords(b.size[0], b.size[1], b.size[2])}`
      : `${part} of ${name} selected`;
  }
  if (it.kind === 'room') {
    const r = plan.rooms.find((x) => x.id === it.id);
    return r ? `${r.name || 'Room'} selected` : null;
  }
  return `${selectionSummary(plan, set)} selected`;
}

/**
 * Simple mode's "In this room" list: the room selected, or the room of the piece or part
 * selected, and the pieces standing in it. Null when the selection names no room.
 */
export function roomPieces(
  plan: PlanScene,
  analysis: PlanAnalysis,
  set: SelectionSet,
): { roomId: string; name: string; pieces: { id: string; label: string }[] } | null {
  const it = set.items[set.primary ?? 0];
  if (!it) return null;
  let roomId: string | null = null;
  if (it.kind === 'room') roomId = it.id;
  if (it.kind === 'furniture' || it.kind === 'part') {
    const f = plan.furniture.find((x) => x.id === it.id);
    roomId = f ? (roomAt(analysis, { x: f.x_mm, y: f.y_mm })?.room.id ?? null) : null;
  }
  const room = roomId ? plan.rooms.find((r) => r.id === roomId) : undefined;
  if (!room) return null;
  const pieces = plan.furniture
    .filter(
      (f) =>
        f.level_id === room.level_id &&
        roomAt(analysis, { x: f.x_mm, y: f.y_mm })?.room.id === room.id,
    )
    .map((f) => ({ id: f.id, label: f.item.label || 'Piece' }));
  return { roomId: room.id, name: room.name || 'Room', pieces };
}
