import {
  type PlanColumn,
  type PlanFinding,
  type PlanLength,
  type PlanLevel,
  PlanLevelLimits,
  PlanLimits,
  type PlanNode,
  type PlanOpening,
  type PlanRoom,
  type PlanScene,
  type PlanWall,
} from '@tatva/contracts';
import { analysePlan, type PlanAnalysis } from './analyse';
import type { PlanCommand } from './commands';
import { PlanCommandError } from './errors';
import { levelView, planIds, planLength, planLevel } from './model';
import { resettleStairs } from './stairs';

/**
 * Levels (DS-015 sub-tasks 2 and 3). A plan-2 holds one to six levels (D-DS-018). Each level's
 * height is its clear wall height (`wall_height`, else the plan's); levels are stacked when the
 * one above starts at this level's elevation plus its height plus the upper level's slab (null
 * slab: 0), D-DS-130. Nothing is moved silently: a gap or an overlap is reported (PL-LVL-01) unless
 * the person asks to keep the floors stacked.
 */

export type LevelCommand =
  | {
      type: 'add_level';
      name: string;
      /** Default: the top of the highest level. A new level always goes above the highest. */
      elevation_mm?: number;
      height_mm: number;
      copy_from?: string;
      copy?: 'none' | 'outline' | 'all';
      id?: string;
    }
  | { type: 'rename_level'; id: string; name: string }
  | { type: 'set_level_height'; id: string; height_mm: number; keep_stacked?: boolean }
  | { type: 'set_level_elevation'; id: string; elevation_mm: number; keep_stacked?: boolean }
  | { type: 'delete_level'; id: string; cascade?: boolean };

/** Level heights the commands accept: the same range as `set_wall_height` (PS-1). */
export const LEVEL_HEIGHT_MM = [2_000, 6_000] as const;
/** Elevations the commands accept (Tatva bound for a home, not a code value). */
export const LEVEL_ELEVATION_MM = [-10_000, 60_000] as const;
/** Two elevations closer than this are taken as equal when checking the stack. */
export const STACK_TOLERANCE_MM = 1;

const r = Math.round;

/** Levels from the lowest elevation up. */
export function levelsByElevation(plan: Pick<PlanScene, 'levels'>): PlanLevel[] {
  return [...plan.levels].sort(
    (a, b) => a.elevation.value_mm - b.elevation.value_mm || a.order - b.order,
  );
}

/** A level's height: its own clear height, else the plan's `wall_height`. */
export function levelHeight(plan: Pick<PlanScene, 'wall_height'>, level: PlanLevel): number {
  return (level.wall_height ?? plan.wall_height).value_mm;
}

/** "Ground floor, 0 m"; "First floor, 3.0 m". */
export function levelLabel(level: Pick<PlanLevel, 'name' | 'elevation'>): string {
  const m = level.elevation.value_mm / 1_000;
  return `${level.name}, ${m === 0 ? '0' : m.toFixed(1)} m`;
}

/** The level directly below `levelId` by elevation, or null. */
export function levelBelow(plan: Pick<PlanScene, 'levels'>, levelId: string): PlanLevel | null {
  const list = levelsByElevation(plan);
  const i = list.findIndex((l) => l.id === levelId);
  return i > 0 ? list[i - 1]! : null;
}

const ORDINAL = ['First', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth', 'Seventh'];

/** A name for the next floor up: "First floor", "Second floor" and so on (editable). */
export function suggestLevelName(plan: Pick<PlanScene, 'levels'>): string {
  const above = plan.levels.filter((l) => l.order > 0).length;
  let name = `${ORDINAL[above] ?? `Floor ${above + 1}`} floor`;
  let i = 2;
  while (plan.levels.some((l) => l.name === name))
    name = `${ORDINAL[above] ?? 'Upper'} floor ${i++}`;
  return name;
}

/** Where a new level would start by default: the top of the highest level. */
export function nextLevelElevation(plan: Pick<PlanScene, 'levels' | 'wall_height'>): number {
  const top = levelsByElevation(plan).at(-1)!;
  return top.elevation.value_mm + levelHeight(plan, top);
}

/** The analysis of every level, keyed by level id. */
export function analyseLevels(plan: PlanScene): Map<string, PlanAnalysis> {
  return new Map(plan.levels.map((l) => [l.id, analysePlan(plan, l.id)]));
}

/**
 * The plan as the editor sees one level (D-DS-137): that level only, with `levels` holding just
 * it, so every single-level engine function and editor component works on it unchanged. Stairs
 * are left out (they join two levels; the editor draws them from the whole plan) and voids,
 * furniture, notes and dimensions are filtered to the level. A single-level plan comes back as the
 * same object. Never saved: the editor applies commands to the whole plan.
 */
export function focusLevel(plan: PlanScene, levelId?: string | null): PlanScene {
  if (plan.levels.length === 1) return plan;
  const level = planLevel(plan, levelId);
  const v = levelView(plan, level.id);
  const on = <T extends { level_id: string }>(list: T[]) =>
    list.filter((x) => x.level_id === level.id);
  return {
    ...v,
    levels: [level],
    stairs: [],
    voids: on(plan.voids),
    furniture: on(plan.furniture),
    annotations: on(plan.annotations),
    dimensions: on(plan.dimensions),
  };
}

const LEVEL_COMMANDS = new Set<string>([
  'add_wall',
  'add_room',
  'add_rect_room',
  'set_underlay',
  'calibrate_underlay',
  'add_column',
  'add_dimension',
  'add_annotation',
]);

/** Gives a command that creates something on a level the active level when it names none. */
export function withActiveLevel(c: PlanCommand, levelId: string): PlanCommand {
  if (!LEVEL_COMMANDS.has(c.type)) return c;
  const cur = (c as { level_id?: string }).level_id;
  return cur ? c : ({ ...c, level_id: levelId } as PlanCommand);
}

/** PL-LVL-01: levels that overlap or leave a gap in elevation (warning, on the upper level). */
export function levelStackFindings(plan: PlanScene): PlanFinding[] {
  const list = levelsByElevation(plan);
  const out: PlanFinding[] = [];
  for (let i = 1; i < list.length; i++) {
    const lo = list[i - 1]!;
    const up = list[i]!;
    const expected = lo.elevation.value_mm + levelHeight(plan, lo) + (up.slab_mm ?? 0);
    const diff = up.elevation.value_mm - expected;
    if (Math.abs(diff) <= STACK_TOLERANCE_MM) continue;
    out.push({
      rule_id: 'PL-LVL-01',
      severity: 'warning',
      basis: 'geometric',
      message:
        diff > 0
          ? `There is a ${r(diff).toLocaleString('en-IN')} mm gap between the top of the ${lo.name} and the ${up.name}.`
          : `The ${up.name} starts ${r(-diff).toLocaleString('en-IN')} mm inside the height of the ${lo.name}.`,
      element_ids: [lo.id, up.id],
      source: null,
      level_id: up.id,
    });
  }
  return out;
}

function needLevel(plan: PlanScene, id: string): PlanLevel {
  const l = plan.levels.find((x) => x.id === id);
  if (!l) throw new PlanCommandError(`No level ${id}.`);
  return l;
}

function checkHeight(v: number) {
  if (!Number.isFinite(v) || v < LEVEL_HEIGHT_MM[0] || v > LEVEL_HEIGHT_MM[1])
    throw new PlanCommandError('A floor height must be 2,000 to 6,000 mm.');
}

function checkName(name: string): string {
  const n = name.trim().slice(0, 40);
  if (!n) throw new PlanCommandError('Give the floor a name.');
  return n;
}

function elevationOf(v: number, old?: PlanLevel['elevation']): PlanLevel['elevation'] {
  const value_mm = r(v);
  if (value_mm === 0) return { value_mm: 0, provenance: null };
  // A moved level keeps the provenance it had; a new or datum level gets the person's.
  if (old?.provenance) return { value_mm, provenance: old.provenance };
  return { value_mm, provenance: planLength(Math.abs(value_mm), 'user').provenance };
}

/** A fresh-id allocator over the plan's ids (deterministic: the same plan gives the same ids). */
function allocator(plan: PlanScene) {
  const used = planIds(plan);
  return (prefix: string) => {
    let i = 1;
    while (used.has(`${prefix}${i}`)) i++;
    const id = `${prefix}${i}`;
    used.add(id);
    return id;
  };
}

/**
 * The parts of `fromId` copied onto `toId` with fresh ids (sub-task 3). `outline`: the exterior
 * walls and their corners. `all`: every wall, corner, door and window, room and column. Lengths
 * keep their provenance. The id map is deterministic: parts are taken in array order and each
 * gets the lowest free id with its prefix.
 */
export function copyLevelParts(
  plan: PlanScene,
  fromId: string,
  toId: string,
  copy: 'outline' | 'all',
): Pick<PlanScene, 'nodes' | 'walls' | 'openings' | 'rooms' | 'columns'> & {
  ids: Map<string, string>;
} {
  const alloc = allocator(plan);
  const ids = new Map<string, string>();
  const src = levelView(plan, fromId);
  const walls0 = src.walls.filter((w) => copy === 'all' || w.kind === 'exterior');
  const nodeIds = new Set(walls0.flatMap((w) => [w.a, w.b]));
  const nodes: PlanNode[] = src.nodes
    .filter((n) => nodeIds.has(n.id))
    .map((n) => {
      const id = alloc('n');
      ids.set(n.id, id);
      return { ...n, id, level_id: toId };
    });
  const walls: PlanWall[] = walls0.map((w) => {
    const id = alloc('w');
    ids.set(w.id, id);
    return { ...w, id, a: ids.get(w.a)!, b: ids.get(w.b)! };
  });
  if (copy === 'outline') return { nodes, walls, openings: [], rooms: [], columns: [], ids };
  const openings: PlanOpening[] = src.openings.map((o) => {
    const id = alloc(o.kind === 'window' ? 'win' : 'door');
    ids.set(o.id, id);
    return { ...o, id, wall_id: ids.get(o.wall_id)! };
  });
  const rooms: PlanRoom[] = src.rooms.map((x) => {
    const id = alloc('room');
    ids.set(x.id, id);
    return { ...x, id, level_id: toId };
  });
  const columns: PlanColumn[] = src.columns.map((c) => {
    const id = alloc('col');
    ids.set(c.id, id);
    return { ...c, id, level_id: toId };
  });
  return { nodes, walls, openings, rooms, columns, ids };
}

function shiftAbove(plan: PlanScene, base: PlanLevel, delta: number): PlanScene {
  if (delta === 0) return plan;
  return {
    ...plan,
    levels: plan.levels.map((l) =>
      l.elevation.value_mm > base.elevation.value_mm
        ? { ...l, elevation: elevationOf(l.elevation.value_mm + delta, l.elevation) }
        : l,
    ),
  };
}

function checkElevationRange(v: number) {
  if (!Number.isFinite(v) || v < LEVEL_ELEVATION_MM[0] || v > LEVEL_ELEVATION_MM[1])
    throw new PlanCommandError('A floor level must be between -10 m and 60 m.');
}

export function applyLevelCommand(plan: PlanScene, c: LevelCommand): PlanScene {
  switch (c.type) {
    case 'add_level': {
      if (plan.levels.length >= PlanLimits.levels)
        throw new PlanCommandError(`A plan can hold up to ${PlanLimits.levels} floors.`);
      const name = checkName(c.name);
      checkHeight(c.height_mm);
      const list = levelsByElevation(plan);
      const top = list.at(-1)!;
      const elevation = c.elevation_mm ?? nextLevelElevation(plan);
      checkElevationRange(elevation);
      if (elevation <= top.elevation.value_mm)
        throw new PlanCommandError(`A new floor goes above the ${top.name}.`);
      const order = Math.max(...plan.levels.map((l) => l.order)) + 1;
      if (order > 20) throw new PlanCommandError('No more floors can be added above.');
      const id = c.id ?? allocator(plan)('l');
      if (planIds(plan).has(id)) throw new PlanCommandError(`The id ${id} is taken.`);
      const level: PlanLevel = {
        id,
        name,
        order,
        elevation: elevationOf(elevation),
        wall_height: planLength(c.height_mm, 'user'),
        slab_mm: null,
        underlay: null,
      };
      let next: PlanScene = { ...plan, levels: [...plan.levels, level] };
      const copy = c.copy ?? 'none';
      if (copy !== 'none') {
        if (!c.copy_from) throw new PlanCommandError('Choose the floor to copy from.');
        needLevel(plan, c.copy_from);
        const parts = copyLevelParts(next, c.copy_from, id, copy);
        const total = {
          nodes: plan.nodes.length + parts.nodes.length,
          walls: plan.walls.length + parts.walls.length,
          openings: plan.openings.length + parts.openings.length,
          rooms: plan.rooms.length + parts.rooms.length,
          columns: plan.columns.length + parts.columns.length,
        };
        for (const k of ['nodes', 'walls', 'openings', 'rooms', 'columns'] as const)
          if (total[k] > PlanLimits[k])
            throw new PlanCommandError(
              `Copying would pass the plan's limit of ${PlanLimits[k].toLocaleString('en-IN')} ${k}.`,
            );
        for (const k of ['nodes', 'walls', 'openings', 'rooms'] as const)
          if (parts[k].length > PlanLevelLimits[k])
            throw new PlanCommandError(`A floor can hold up to ${PlanLevelLimits[k]} ${k}.`);
        next = {
          ...next,
          nodes: [...next.nodes, ...parts.nodes],
          walls: [...next.walls, ...parts.walls],
          openings: [...next.openings, ...parts.openings],
          rooms: [...next.rooms, ...parts.rooms],
          columns: [...next.columns, ...parts.columns],
        };
      }
      return next;
    }
    case 'rename_level': {
      needLevel(plan, c.id);
      const name = checkName(c.name);
      return { ...plan, levels: plan.levels.map((l) => (l.id === c.id ? { ...l, name } : l)) };
    }
    case 'set_level_height': {
      const level = needLevel(plan, c.id);
      checkHeight(c.height_mm);
      const old = levelHeight(plan, level);
      const wall_height: PlanLength = planLength(c.height_mm, 'user');
      let next: PlanScene = {
        ...plan,
        levels: plan.levels.map((l) => (l.id === c.id ? { ...l, wall_height } : l)),
      };
      if (c.keep_stacked) next = shiftAbove(next, level, r(c.height_mm) - old);
      return resettleStairs(next);
    }
    case 'set_level_elevation': {
      const level = needLevel(plan, c.id);
      checkElevationRange(c.elevation_mm);
      const v = r(c.elevation_mm);
      const list = levelsByElevation(plan);
      const i = list.findIndex((l) => l.id === c.id);
      const below = list[i - 1];
      const above = list[i + 1];
      if (below && v <= below.elevation.value_mm)
        throw new PlanCommandError(`The ${level.name} cannot go down to the ${below.name}.`);
      if (!c.keep_stacked && above && v >= above.elevation.value_mm)
        throw new PlanCommandError(`The ${level.name} cannot go up to the ${above.name}.`);
      let next: PlanScene = c.keep_stacked
        ? shiftAbove(plan, level, v - level.elevation.value_mm)
        : plan;
      next = {
        ...next,
        levels: next.levels.map((l) =>
          l.id === c.id ? { ...l, elevation: elevationOf(v, l.elevation) } : l,
        ),
      };
      return resettleStairs(next);
    }
    case 'delete_level': {
      needLevel(plan, c.id);
      if (plan.levels.length === 1) throw new PlanCommandError('A plan needs at least one floor.');
      const stairs = plan.stairs.filter((s) => s.from_level_id === c.id || s.to_level_id === c.id);
      if (stairs.length && !c.cascade)
        throw new PlanCommandError(
          'A stair joins this floor. Delete the stair with it, or remove the stair first.',
        );
      const gone = new Set(stairs.map((s) => s.id));
      const nodes = new Set(plan.nodes.filter((n) => n.level_id === c.id).map((n) => n.id));
      const walls = new Set(plan.walls.filter((w) => nodes.has(w.a)).map((w) => w.id));
      const keep = <T extends { level_id: string }>(list: T[]) =>
        list.filter((x) => x.level_id !== c.id);
      // W3.03: a floor's cabinet runs go with it (as its furniture does).
      const cabinets = plan.cabinet_runs ? keep(plan.cabinet_runs) : undefined;
      const panels = plan.panel_designs ? keep(plan.panel_designs) : undefined;
      const { cabinet_runs: _cabinets, panel_designs: _panels, ...rest } = plan;
      return {
        ...rest,
        ...(cabinets?.length ? { cabinet_runs: cabinets } : {}),
        ...(panels?.length ? { panel_designs: panels } : {}),
        levels: plan.levels.filter((l) => l.id !== c.id),
        nodes: keep(plan.nodes),
        walls: plan.walls.filter((w) => !walls.has(w.id)),
        openings: plan.openings.filter((o) => !walls.has(o.wall_id)),
        rooms: keep(plan.rooms),
        columns: keep(plan.columns),
        stairs: plan.stairs.filter((s) => !gone.has(s.id)),
        voids: keep(plan.voids).filter((v) => v.stair_id === null || !gone.has(v.stair_id)),
        furniture: keep(plan.furniture),
        annotations: keep(plan.annotations),
        dimensions: keep(plan.dimensions),
      };
    }
  }
}

/** What deleting a level also removes, for the confirmation dialog (sub-task 13). */
export function levelDeletion(plan: PlanScene, levelId: string) {
  const stairs = plan.stairs.filter(
    (s) => s.from_level_id === levelId || s.to_level_id === levelId,
  );
  const gone = new Set(stairs.map((s) => s.id));
  const view = levelView(plan, levelId);
  return {
    walls: view.walls.length,
    rooms: view.rooms.length,
    openings: view.openings.length,
    columns: view.columns.length,
    stairs: stairs.length,
    voids: plan.voids.filter(
      (v) => v.level_id === levelId || (v.stair_id !== null && gone.has(v.stair_id)),
    ).length,
  };
}
