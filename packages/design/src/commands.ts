import type {
  CeilingDesign,
  DesignScene,
  Measurement,
  Opening,
  SceneObject,
} from '@tatva/contracts';
import { bounds, footprint, normaliseDegrees } from './geometry';
import { libraryItem, libraryMaterial } from './library';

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
  | { type: 'remove_opening'; id: string };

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

export function nextId(scene: DesignScene, prefix: string): string {
  const used = new Set([
    scene.room.id,
    ...scene.objects.map((o) => o.id),
    ...scene.room.openings.map((o) => o.id),
  ]);
  for (let n = 1; ; n++) {
    const id = `${prefix}-${n}`;
    if (!used.has(id)) return id;
  }
}

function find(scene: DesignScene, id: string): SceneObject {
  const o = scene.objects.find((x) => x.id === id);
  if (!o) throw new CommandError('NOT_FOUND', `No object ${id}`);
  return o;
}

function editable(scene: DesignScene, id: string): SceneObject {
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

function replaceObject(scene: DesignScene, next: SceneObject): DesignScene {
  return { ...scene, objects: scene.objects.map((o) => (o.id === next.id ? next : o)) };
}

/**
 * Snaps a proposed centre: to the 50 mm grid, then flush to any wall the footprint comes within
 * 100 mm of. Rotation is unchanged. Returns integer millimetres.
 */
export function snapPosition(scene: DesignScene, obj: SceneObject, x: number, y: number) {
  let sx = Math.round(x / SNAP_GRID_MM) * SNAP_GRID_MM;
  let sy = Math.round(y / SNAP_GRID_MM) * SNAP_GRID_MM;
  const b = bounds(footprint({ ...obj, x_mm: sx, y_mm: sy }));
  const W = scene.room.width.value_mm;
  const D = scene.room.depth.value_mm;
  if (Math.abs(b.minX) <= SNAP_WALL_MM) sx -= b.minX;
  else if (Math.abs(W - b.maxX) <= SNAP_WALL_MM) sx += W - b.maxX;
  if (Math.abs(b.minY) <= SNAP_WALL_MM) sy -= b.minY;
  else if (Math.abs(D - b.maxY) <= SNAP_WALL_MM) sy += D - b.maxY;
  return { x_mm: Math.round(sx), y_mm: Math.round(sy) };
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

export function applyCommand(scene: DesignScene, cmd: DesignCommand): DesignScene {
  switch (cmd.type) {
    case 'move': {
      const o = editable(scene, cmd.id);
      return replaceObject(scene, { ...o, x_mm: Math.round(cmd.x_mm), y_mm: Math.round(cmd.y_mm) });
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

export interface History {
  past: DesignScene[];
  present: DesignScene;
  future: DesignScene[];
}

export const HISTORY_LIMIT = 100;

export function startHistory(scene: DesignScene): History {
  return { past: [], present: scene, future: [] };
}

export function commit(h: History, next: DesignScene): History {
  if (next === h.present) return h;
  return { past: [...h.past, h.present].slice(-HISTORY_LIMIT), present: next, future: [] };
}

export function run(h: History, cmd: DesignCommand): History {
  return commit(h, applyCommand(h.present, cmd));
}

export function undo(h: History): History {
  const prev = h.past[h.past.length - 1];
  if (!prev) return h;
  return { past: h.past.slice(0, -1), present: prev, future: [h.present, ...h.future] };
}

export function redo(h: History): History {
  const [next, ...rest] = h.future;
  if (!next) return h;
  return { past: [...h.past, h.present], present: next, future: rest };
}
