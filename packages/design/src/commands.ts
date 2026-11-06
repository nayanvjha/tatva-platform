import type {
  CeilingDesign,
  DesignScene,
  DesignSceneAny,
  DesignSceneV2,
  Measurement,
  Opening,
  RoomNotch,
  RoomShapeV2,
  RuleOverride,
  SceneObject,
  ServicePoint,
  StructureBeam,
  StructureColumn,
  StructureElement,
} from '@tatva/contracts';
import { bounds, footprint, normaliseDegrees, overlaps } from './geometry';
import { libraryItem, libraryMaterial } from './library';
import { notchRects, rectPolygon } from './outline';
import { OVERRIDABLE_RULE_IDS } from './rules';

/**
 * Every edit to a scene is a command: a plain object that a pure function applies, so the app,
 * the API and a future natural-language or AI layer all change the design the same way, and
 * undo is just the previous scene. Commands never invent geometry: sizes come from the user or
 * the library item, and each command keeps every other object unchanged.
 */
export type DesignCommand =
  | { type: 'move'; id: string; x_mm: number; y_mm: number }
  | { type: 'rotate'; id: string; rotation_deg: number }
  | { type: 'resize'; id: string; width_mm?: number; depth_mm?: number; height_mm?: number }
  | { type: 'set_material'; id: string; material_id: string }
  | { type: 'replace_item'; id: string; catalog_id: string }
  | { type: 'add_item'; catalog_id: string; id?: string; x_mm?: number; y_mm?: number }
  /** TB-7 (D-TB-47): place a fully specified object, e.g. a bench option the engine proposed. */
  | { type: 'place'; object: SceneObject }
  | { type: 'remove'; id: string }
  | { type: 'duplicate'; id: string; new_id?: string }
  | { type: 'set_locked'; id: string; locked: boolean }
  | {
      type: 'set_room_dimension';
      field: 'width' | 'depth' | 'ceiling_height';
      measurement: Measurement;
    }
  | { type: 'set_surface_material'; surface: 'floor' | 'wall'; material_id: string | null }
  | { type: 'set_ceiling'; ceiling: Partial<CeilingDesign> }
  | { type: 'set_air_conditioned'; value: boolean }
  | { type: 'upsert_opening'; opening: Opening }
  | { type: 'remove_opening'; id: string }
  // TB-8 (D-TB-64): groups and alignment, on v1 and v2 scenes (group_id is in v1).
  | { type: 'group'; ids: string[] }
  | { type: 'ungroup'; group_id: string }
  | { type: 'align'; ids: string[]; edge: AlignEdge }
  // TB-8 (D-TB-55): v2 only. On a v1 scene they throw INVALID; upgrade the scene first.
  | { type: 'add_structure'; element: StructureElement }
  | { type: 'update_structure'; id: string; patch: StructurePatch }
  | { type: 'remove_structure'; id: string }
  | { type: 'add_service'; service: ServicePoint }
  | { type: 'update_service'; id: string; patch: Partial<Omit<ServicePoint, 'id'>> }
  | { type: 'remove_service'; id: string }
  | { type: 'set_room_shape'; shape: RoomShapeV2; notches: RoomNotch[] }
  | { type: 'set_wall_thickness'; mm: number | null }
  // TB-8 (D-TB-61): a project value for an assumption rule, with its reason; v2 only. The server
  // stamps `by_user_id` and `at`; the app sends them as null.
  | { type: 'set_rule_override'; override: RuleOverride }
  | { type: 'remove_rule_override'; rule_id: string };

/** Left, right, top and bottom line up footprint edges; centre_x lines up centres across (one
 * x), centre_y lines them up down the plan (one y). */
export type AlignEdge = 'left' | 'right' | 'top' | 'bottom' | 'centre_x' | 'centre_y';

/** A change to a column or a beam; the id and kind never change. */
export type StructurePatch =
  Partial<Omit<StructureColumn, 'id' | 'kind'>> | Partial<Omit<StructureBeam, 'id' | 'kind'>>;

/** The command names that need a v2 scene. */
export const V2_ONLY_COMMANDS: readonly DesignCommand['type'][] = [
  'add_structure',
  'update_structure',
  'remove_structure',
  'add_service',
  'update_service',
  'remove_service',
  'set_room_shape',
  'set_wall_thickness',
  'set_rule_override',
  'remove_rule_override',
];

export class CommandError extends Error {
  constructor(
    readonly code: 'NOT_FOUND' | 'LOCKED' | 'INVALID',
    message: string,
  ) {
    super(message);
  }
}

export const SNAP_GRID_MM = 50;
const SNAP_WALL_MM = 100;

export function nextId(scene: DesignSceneAny, prefix: string): string {
  const used = new Set([
    scene.room.id,
    ...scene.objects.map((o) => o.id),
    ...scene.room.openings.map((o) => o.id),
    ...(scene.schema_version === 2
      ? [...scene.structure.map((e) => e.id), ...scene.services.map((e) => e.id)]
      : []),
  ]);
  for (let n = 1; ; n++) {
    const id = `${prefix}-${n}`;
    if (!used.has(id)) return id;
  }
}

function find(scene: DesignSceneAny, id: string): SceneObject {
  const o = scene.objects.find((x) => x.id === id);
  if (!o) throw new CommandError('NOT_FOUND', `No object ${id}`);
  return o;
}

function editable(scene: DesignSceneAny, id: string): SceneObject {
  const o = find(scene, id);
  if (o.locked) throw new CommandError('LOCKED', `${o.label} is locked`);
  return o;
}

const dim = (v: number | undefined, label: string) => {
  if (v === undefined) return undefined;
  if (!Number.isFinite(v) || Math.round(v) < 10 || Math.round(v) > 20_000) {
    throw new CommandError('INVALID', `${label} must be between 10 and 20,000 mm`);
  }
  return Math.round(v);
};

function replaceObject<S extends DesignSceneAny>(scene: S, next: SceneObject): S {
  return { ...scene, objects: scene.objects.map((o) => (o.id === next.id ? next : o)) };
}

function replaceObjects<S extends DesignSceneAny>(scene: S, next: SceneObject[]): S {
  const by = new Map(next.map((o) => [o.id, o]));
  return { ...scene, objects: scene.objects.map((o) => by.get(o.id) ?? o) };
}

/** Two or more distinct ids, every one an object. */
function several(scene: DesignSceneAny, ids: string[]): SceneObject[] {
  const unique = [...new Set(ids)];
  if (unique.length < 2) throw new CommandError('INVALID', 'Choose two or more pieces');
  return unique.map((id) => find(scene, id));
}

export function nextGroupId(scene: DesignSceneAny): string {
  const used = new Set(scene.objects.map((o) => o.group_id).filter(Boolean));
  for (let n = 1; ; n++) {
    const id = `group-${n}`;
    if (!used.has(id) && !scene.objects.some((o) => o.id === id)) return id;
  }
}

function v2(scene: DesignSceneAny, type: string): DesignSceneV2 {
  if (scene.schema_version !== 2) {
    throw new CommandError('INVALID', `${type} needs a version 2 scene; upgrade it first`);
  }
  return scene;
}

function sceneIdTaken(scene: DesignSceneV2, id: string) {
  return (
    id === scene.room.id ||
    scene.objects.some((o) => o.id === id) ||
    scene.room.openings.some((o) => o.id === id) ||
    scene.structure.some((e) => e.id === id) ||
    scene.services.some((e) => e.id === id)
  );
}

/** Moves the footprint's bounding box out of any notch it overlaps, by the shortest way that
 * stays inside the room, so it ends flush against the notch wall (TB-8). */
function outOfNotches(scene: DesignSceneAny, obj: SceneObject, x: number, y: number) {
  const W = scene.room.width.value_mm;
  const D = scene.room.depth.value_mm;
  let sx = x;
  let sy = y;
  for (const { rect } of notchRects(scene)) {
    const poly = footprint({ ...obj, x_mm: sx, y_mm: sy });
    if (!overlaps(poly, rectPolygon(rect))) continue;
    const b = bounds(poly);
    const moves = [
      { dx: rect.minX - b.maxX, dy: 0 },
      { dx: rect.maxX - b.minX, dy: 0 },
      { dx: 0, dy: rect.minY - b.maxY },
      { dx: 0, dy: rect.maxY - b.minY },
    ].filter(
      (m) => b.minX + m.dx >= 0 && b.maxX + m.dx <= W && b.minY + m.dy >= 0 && b.maxY + m.dy <= D,
    );
    const best = moves.sort((a, c) => Math.hypot(a.dx, a.dy) - Math.hypot(c.dx, c.dy))[0];
    if (best) {
      sx += best.dx;
      sy += best.dy;
    }
  }
  return { x: sx, y: sy };
}

/**
 * Snaps a proposed centre: to the 50 mm grid, then flush to any wall the footprint comes within
 * 100 mm of. Rotation is unchanged. Returns integer millimetres.
 */
export function snapPosition(scene: DesignSceneAny, obj: SceneObject, x: number, y: number) {
  let sx = Math.round(x / SNAP_GRID_MM) * SNAP_GRID_MM;
  let sy = Math.round(y / SNAP_GRID_MM) * SNAP_GRID_MM;
  const b = bounds(footprint({ ...obj, x_mm: sx, y_mm: sy }));
  const W = scene.room.width.value_mm;
  const D = scene.room.depth.value_mm;
  if (Math.abs(b.minX) <= SNAP_WALL_MM) sx -= b.minX;
  else if (Math.abs(W - b.maxX) <= SNAP_WALL_MM) sx += W - b.maxX;
  if (Math.abs(b.minY) <= SNAP_WALL_MM) sy -= b.minY;
  else if (Math.abs(D - b.maxY) <= SNAP_WALL_MM) sy += D - b.maxY;
  // TB-8: never into a notch; flush to its wall instead.
  const out = outOfNotches(scene, obj, sx, sy);
  return { x_mm: Math.round(out.x), y_mm: Math.round(out.y) };
}

export function objectFromLibrary(
  catalogId: string,
  id: string,
  x: number,
  y: number,
): SceneObject {
  const item = libraryItem(catalogId);
  if (!item) throw new CommandError('NOT_FOUND', `No library item ${catalogId}`);
  return {
    id,
    catalog_id: item.id,
    category: item.category,
    label: item.label,
    x_mm: Math.round(x),
    y_mm: Math.round(y),
    rotation_deg: 0,
    width_mm: item.width_mm,
    depth_mm: item.depth_mm,
    height_mm: item.height_mm,
    elevation_mm: 0,
    material_id: item.default_material_id,
    front_access: item.front_access,
    floor_layer: item.category === 'rug',
    locked: false,
    group_id: null,
  };
}

/**
 * Applies one command and returns a new scene of the same version. Commands that need v2 parts
 * (structure, services, room shape, wall thickness) throw INVALID on a v1 scene: start the history
 * from `upgradeScene(scene)` to use them.
 */
export function applyCommand<S extends DesignSceneAny>(scene: S, cmd: DesignCommand): S {
  switch (cmd.type) {
    case 'move': {
      const o = editable(scene, cmd.id);
      const x = Math.round(cmd.x_mm);
      const y = Math.round(cmd.y_mm);
      if (!o.group_id) return replaceObject(scene, { ...o, x_mm: x, y_mm: y });
      // TB-8 (D-TB-64): a grouped piece moves its whole group by the same distance.
      const dx = x - o.x_mm;
      const dy = y - o.y_mm;
      const members = scene.objects.filter((m) => m.group_id === o.group_id);
      const locked = members.find((m) => m.locked);
      if (locked) throw new CommandError('LOCKED', `${locked.label} is locked`);
      return replaceObjects(
        scene,
        members.map((m) => ({ ...m, x_mm: m.x_mm + dx, y_mm: m.y_mm + dy })),
      );
    }
    case 'group': {
      const objs = several(scene, cmd.ids);
      const group_id = nextGroupId(scene);
      return replaceObjects(
        scene,
        objs.map((o) => ({ ...o, group_id })),
      );
    }
    case 'ungroup': {
      const members = scene.objects.filter((o) => o.group_id === cmd.group_id);
      if (!members.length) throw new CommandError('NOT_FOUND', `No group ${cmd.group_id}`);
      return replaceObjects(
        scene,
        members.map((o) => ({ ...o, group_id: null })),
      );
    }
    case 'align': {
      // Each piece moves on its own (its group does not follow); locked pieces refuse.
      const objs = several(scene, cmd.ids);
      const locked = objs.find((o) => o.locked);
      if (locked) throw new CommandError('LOCKED', `${locked.label} is locked`);
      const boxes = objs.map((o) => ({ o, b: bounds(footprint(o)) }));
      const minX = Math.min(...boxes.map((x) => x.b.minX));
      const maxX = Math.max(...boxes.map((x) => x.b.maxX));
      const minY = Math.min(...boxes.map((x) => x.b.minY));
      const maxY = Math.max(...boxes.map((x) => x.b.maxY));
      const next = boxes.map(({ o, b }) => {
        let dx = 0;
        let dy = 0;
        if (cmd.edge === 'left') dx = minX - b.minX;
        if (cmd.edge === 'right') dx = maxX - b.maxX;
        if (cmd.edge === 'top') dy = minY - b.minY;
        if (cmd.edge === 'bottom') dy = maxY - b.maxY;
        if (cmd.edge === 'centre_x') dx = (minX + maxX) / 2 - (b.minX + b.maxX) / 2;
        if (cmd.edge === 'centre_y') dy = (minY + maxY) / 2 - (b.minY + b.maxY) / 2;
        return { ...o, x_mm: Math.round(o.x_mm + dx), y_mm: Math.round(o.y_mm + dy) };
      });
      return replaceObjects(scene, next);
    }
    case 'add_structure': {
      const s2 = v2(scene, cmd.type);
      if (sceneIdTaken(s2, cmd.element.id))
        throw new CommandError('INVALID', `Id ${cmd.element.id} is taken`);
      return { ...s2, structure: [...s2.structure, cmd.element] } as S;
    }
    case 'update_structure': {
      const s2 = v2(scene, cmd.type);
      const el = s2.structure.find((e) => e.id === cmd.id);
      if (!el) throw new CommandError('NOT_FOUND', `No column or beam ${cmd.id}`);
      const next = { ...el, ...cmd.patch, id: el.id, kind: el.kind } as StructureElement;
      return { ...s2, structure: s2.structure.map((e) => (e.id === cmd.id ? next : e)) } as S;
    }
    case 'remove_structure': {
      const s2 = v2(scene, cmd.type);
      if (!s2.structure.some((e) => e.id === cmd.id))
        throw new CommandError('NOT_FOUND', `No column or beam ${cmd.id}`);
      return { ...s2, structure: s2.structure.filter((e) => e.id !== cmd.id) } as S;
    }
    case 'add_service': {
      const s2 = v2(scene, cmd.type);
      if (sceneIdTaken(s2, cmd.service.id))
        throw new CommandError('INVALID', `Id ${cmd.service.id} is taken`);
      return { ...s2, services: [...s2.services, cmd.service] } as S;
    }
    case 'update_service': {
      const s2 = v2(scene, cmd.type);
      const sp = s2.services.find((e) => e.id === cmd.id);
      if (!sp) throw new CommandError('NOT_FOUND', `No service point ${cmd.id}`);
      const next = { ...sp, ...cmd.patch, id: sp.id };
      return { ...s2, services: s2.services.map((e) => (e.id === cmd.id ? next : e)) } as S;
    }
    case 'remove_service': {
      const s2 = v2(scene, cmd.type);
      if (!s2.services.some((e) => e.id === cmd.id))
        throw new CommandError('NOT_FOUND', `No service point ${cmd.id}`);
      return { ...s2, services: s2.services.filter((e) => e.id !== cmd.id) } as S;
    }
    case 'set_room_shape': {
      const s2 = v2(scene, cmd.type);
      if (cmd.shape === 'rectangle' && cmd.notches.length)
        throw new CommandError('INVALID', 'A rectangular room has no notches');
      if (cmd.shape === 'l_shape' && !cmd.notches.length)
        throw new CommandError('INVALID', 'An L-shaped room needs a cut-out corner');
      if (new Set(cmd.notches.map((n) => n.corner)).size !== cmd.notches.length)
        throw new CommandError('INVALID', 'One cut-out per corner');
      return { ...s2, room: { ...s2.room, shape: cmd.shape, notches: cmd.notches } } as S;
    }
    case 'set_wall_thickness': {
      const s2 = v2(scene, cmd.type);
      if (cmd.mm !== null && (!Number.isInteger(cmd.mm) || cmd.mm < 1 || cmd.mm > 1_000))
        throw new CommandError('INVALID', 'Wall thickness must be between 1 and 1,000 mm');
      return { ...s2, room: { ...s2.room, wall_thickness_mm: cmd.mm } } as S;
    }
    case 'set_rule_override': {
      const s2 = v2(scene, cmd.type);
      const o = cmd.override;
      if (!OVERRIDABLE_RULE_IDS.includes(o.rule_id))
        throw new CommandError('INVALID', `${o.rule_id} cannot be changed for a project`);
      const reason = o.reason.trim();
      if (reason.length < 10 || reason.length > 300)
        throw new CommandError('INVALID', 'Give a reason of 10 to 300 characters');
      const values = Object.entries(o.values);
      if (!values.length || values.some(([, v]) => !Number.isInteger(v) || v < 0 || v > 100_000))
        throw new CommandError('INVALID', 'Values must be whole millimetres from 0 to 100,000');
      const next: RuleOverride = { ...o, reason };
      const exists = s2.rule_overrides.some((r) => r.rule_id === o.rule_id);
      const rule_overrides = exists
        ? s2.rule_overrides.map((r) => (r.rule_id === o.rule_id ? next : r))
        : [...s2.rule_overrides, next];
      return { ...s2, rule_overrides } as S;
    }
    case 'remove_rule_override': {
      const s2 = v2(scene, cmd.type);
      if (!s2.rule_overrides.some((r) => r.rule_id === cmd.rule_id))
        throw new CommandError('NOT_FOUND', `No override for ${cmd.rule_id}`);
      return {
        ...s2,
        rule_overrides: s2.rule_overrides.filter((r) => r.rule_id !== cmd.rule_id),
      } as S;
    }
    case 'rotate': {
      const o = editable(scene, cmd.id);
      return replaceObject(scene, { ...o, rotation_deg: normaliseDegrees(cmd.rotation_deg) });
    }
    case 'resize': {
      const o = editable(scene, cmd.id);
      return replaceObject(scene, {
        ...o,
        width_mm: dim(cmd.width_mm, 'Width') ?? o.width_mm,
        depth_mm: dim(cmd.depth_mm, 'Depth') ?? o.depth_mm,
        height_mm: dim(cmd.height_mm, 'Height') ?? o.height_mm,
      });
    }
    case 'set_material': {
      const o = editable(scene, cmd.id);
      if (!libraryMaterial(cmd.material_id))
        throw new CommandError('NOT_FOUND', `No material ${cmd.material_id}`);
      return replaceObject(scene, { ...o, material_id: cmd.material_id });
    }
    case 'replace_item': {
      // Keeps the id, position, rotation and lock; takes the new item's size and default finish.
      const o = editable(scene, cmd.id);
      const fresh = objectFromLibrary(cmd.catalog_id, o.id, o.x_mm, o.y_mm);
      return replaceObject(scene, { ...fresh, rotation_deg: o.rotation_deg, group_id: o.group_id });
    }
    case 'place': {
      if (scene.objects.some((o) => o.id === cmd.object.id))
        throw new CommandError('INVALID', `Id ${cmd.object.id} is taken`);
      return { ...scene, objects: [...scene.objects, cmd.object] };
    }
    case 'add_item': {
      const id = cmd.id ?? nextId(scene, cmd.catalog_id.split('-')[0] ?? 'item');
      if (scene.objects.some((o) => o.id === id))
        throw new CommandError('INVALID', `Id ${id} is taken`);
      const x = cmd.x_mm ?? scene.room.width.value_mm / 2;
      const y = cmd.y_mm ?? scene.room.depth.value_mm / 2;
      return { ...scene, objects: [...scene.objects, objectFromLibrary(cmd.catalog_id, id, x, y)] };
    }
    case 'remove': {
      editable(scene, cmd.id);
      return { ...scene, objects: scene.objects.filter((o) => o.id !== cmd.id) };
    }
    case 'duplicate': {
      const o = find(scene, cmd.id);
      const id = cmd.new_id ?? nextId(scene, o.catalog_id.split('-')[0] ?? 'item');
      const copy = {
        ...o,
        id,
        x_mm: o.x_mm + SNAP_GRID_MM * 4,
        y_mm: o.y_mm + SNAP_GRID_MM * 4,
        locked: false,
      };
      return { ...scene, objects: [...scene.objects, copy] };
    }
    case 'set_locked': {
      const o = find(scene, cmd.id);
      return replaceObject(scene, { ...o, locked: cmd.locked });
    }
    case 'set_room_dimension':
      return { ...scene, room: { ...scene.room, [cmd.field]: cmd.measurement } };
    case 'set_surface_material':
      if (cmd.material_id && !libraryMaterial(cmd.material_id)) {
        throw new CommandError('NOT_FOUND', `No material ${cmd.material_id}`);
      }
      return {
        ...scene,
        room: {
          ...scene.room,
          [cmd.surface === 'floor' ? 'floor_material_id' : 'wall_material_id']: cmd.material_id,
        },
      };
    case 'set_ceiling':
      return { ...scene, ceiling: { ...scene.ceiling, ...cmd.ceiling } };
    case 'set_air_conditioned':
      return { ...scene, room: { ...scene.room, air_conditioned: cmd.value } };
    case 'upsert_opening': {
      const exists = scene.room.openings.some((o) => o.id === cmd.opening.id);
      const openings = exists
        ? scene.room.openings.map((o) => (o.id === cmd.opening.id ? cmd.opening : o))
        : [...scene.room.openings, cmd.opening];
      return { ...scene, room: { ...scene.room, openings } };
    }
    case 'remove_opening':
      return {
        ...scene,
        room: { ...scene.room, openings: scene.room.openings.filter((o) => o.id !== cmd.id) },
      };
  }
}

// ---------------------------------------------------------------------------------------------
// Undo and redo

/** Undo history for one scene version: a v1 history stays v1 (the default, as installed apps
 * use it), a v2 history stays v2. */
export interface History<S extends DesignSceneAny = DesignScene> {
  past: S[];
  present: S;
  future: S[];
}

export const HISTORY_LIMIT = 100;

export function startHistory<S extends DesignSceneAny>(scene: S): History<S> {
  return { past: [], present: scene, future: [] };
}

export function commit<S extends DesignSceneAny>(h: History<S>, next: S): History<S> {
  if (next === h.present) return h;
  return { past: [...h.past, h.present].slice(-HISTORY_LIMIT), present: next, future: [] };
}

export function run<S extends DesignSceneAny>(h: History<S>, cmd: DesignCommand): History<S> {
  return commit(h, applyCommand(h.present, cmd));
}

export function undo<S extends DesignSceneAny>(h: History<S>): History<S> {
  const prev = h.past[h.past.length - 1];
  if (!prev) return h;
  return { past: h.past.slice(0, -1), present: prev, future: [h.present, ...h.future] };
}

export function redo<S extends DesignSceneAny>(h: History<S>): History<S> {
  const [next, ...rest] = h.future;
  if (!next) return h;
  return { past: [...h.past, h.present], present: next, future: rest };
}
