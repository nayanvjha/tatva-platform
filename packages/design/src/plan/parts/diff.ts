import {
  PART_APPLY_COMMAND_TYPES,
  partBoxMm,
  type PartBoxMm,
  type PartDiffRow,
  PartSpec,
  type PieceChange,
  type PlanFurniture,
  type PlanScene,
} from '@tatva/contracts';
import { pieceHasClearanceShortfall } from '../furniture/clearance';
import { canonicalJson } from '../generate-v2/rng';
import {
  applyFurnitureCommand,
  FurnitureCommandError,
  type FurnitureCommand,
} from '../furniture/commands';
import {
  applyPartCommand,
  assertPartCommandType,
  PART_FAMILIES,
  type PartCommand,
} from './commands';
import { paramsDriving } from './dimension';
import { PartSpecError, finding } from './errors';
import { partGeometryKey } from './spec-hash';

/** AHS-P03.2: what `/parts/apply` runs: the part commands and the two piece transforms. */
export type PartApplyCommand =
  PartCommand | Extract<FurnitureCommand, { type: 'move_furniture' | 'rotate_furniture' }>;

const TRANSFORMS = new Set(['move_furniture', 'rotate_furniture']);

/**
 * The `/parts/apply` allow-list (AHS-P03.2): the part commands plus `move_furniture` and
 * `rotate_furniture`. Adding, resizing or removing a piece is still pointed at the plan commands.
 */
export function assertPartApplyCommandType(type: string): asserts type is PartApplyCommand['type'] {
  if ((PART_APPLY_COMMAND_TYPES as readonly string[]).includes(type)) return;
  assertPartCommandType(type);
}

/** The piece a command acts on (`furniture_id` for part commands, `id` for transforms). */
export const commandObjectId = (c: PartApplyCommand): string =>
  'furniture_id' in c ? c.furniture_id : c.id;

const box = (p: Parameters<typeof partBoxMm>[0]): PartBoxMm | null => {
  const b = partBoxMm(p);
  return b ? { min: [...b.min], max: [...b.max] } : null;
};

/** Param keys whose stored values differ between two specs (a key added or dropped counts). */
function changedParams(before: PartSpec | undefined, after: PartSpec | undefined): Set<string> {
  const a = before?.params ?? {};
  const b = after?.params ?? {};
  return new Set([...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => a[k] !== b[k]));
}

/**
 * AHS-P03.2: the part-by-part difference between two specs of one piece, by part id: added,
 * removed and changed parts with their boxes before and after (local mm, from the generator's own
 * boxes, never a mesh), the changed params the family declares as driving each part, and the
 * finishes. Parts in the new spec's order, then removed parts in the old order. Unchanged parts
 * have no row. `partDiff` (AHS-P02.7 proposals) is this function.
 */
export function diffPartSpecs(
  before: PartSpec | undefined,
  after: PartSpec | undefined,
): PartDiffRow[] {
  const changed = changedParams(before, after);
  const gen = PART_FAMILIES.get((after ?? before)?.family ?? 'table');
  const driving = (id: string) => (gen ? paramsDriving(gen, id).filter((k) => changed.has(k)) : []);
  const was = new Map((before?.parts ?? []).map((p) => [p.id, p]));
  const rows: PartDiffRow[] = [];
  for (const p of after?.parts ?? []) {
    const old = was.get(p.id);
    if (!old) {
      rows.push({
        part_id: p.id,
        change: 'added',
        fields: [],
        bbox_before: null,
        bbox_after: box(p),
        params_changed: driving(p.id),
        finish_before: null,
        finish_after: p.finish_id,
      });
      continue;
    }
    was.delete(p.id);
    const fields: string[] = [];
    if (JSON.stringify(old.frame) !== JSON.stringify(p.frame)) fields.push('frame');
    if (JSON.stringify(old.ops) !== JSON.stringify(p.ops)) fields.push('ops');
    if (old.finish_id !== p.finish_id) fields.push('finish_id');
    if ((old.parent ?? null) !== (p.parent ?? null)) fields.push('parent');
    if (old.board_mm !== p.board_mm) fields.push('board_mm');
    if (old.grain !== p.grain) fields.push('grain');
    if (!fields.length) continue;
    rows.push({
      part_id: p.id,
      change: 'changed',
      fields,
      bbox_before: box(old),
      bbox_after: box(p),
      params_changed: partGeometryKey(old) === partGeometryKey(p) ? [] : driving(p.id),
      finish_before: old.finish_id,
      finish_after: p.finish_id,
    });
  }
  for (const p of was.values())
    rows.push({
      part_id: p.id,
      change: 'removed',
      fields: [],
      bbox_before: box(p),
      bbox_after: null,
      params_changed: driving(p.id),
      finish_before: p.finish_id,
      finish_after: null,
    });
  return rows;
}

/** Two specs (or their absence) equal by value, in canonical form. */
const sameSpec = (a: PartSpec | undefined, b: PartSpec | undefined): boolean =>
  a === b || (!!a && !!b && canonicalJson(a) === canonicalJson(b));

const place = (f: PlanFurniture) => ({
  x_mm: f.x_mm,
  y_mm: f.y_mm,
  rotation_deg: f.rotation_deg,
});

/**
 * AHS-P03.2: what happened to one piece between two plans: envelope, place, whether the spec or
 * the footprint changed, and (only when the footprint changed) whether the piece now lacks
 * walking space (`pieceHasClearanceShortfall`, which re-runs `clearanceZones`; layer 3, a
 * warning). Null when the piece is missing from either plan or nothing about it changed.
 */
export function pieceChange(before: PlanScene, after: PlanScene, id: string): PieceChange | null {
  const a = before.furniture.find((f) => f.id === id);
  const b = after.furniture.find((f) => f.id === id);
  if (!a || !b || a === b) return null;
  // By value: a replay compares scenes parsed afresh from stored rows, never the same objects.
  const specChanged = !sameSpec(a.part_spec, b.part_spec);
  const footprintChanged =
    a.x_mm !== b.x_mm ||
    a.y_mm !== b.y_mm ||
    a.rotation_deg !== b.rotation_deg ||
    a.size.width_mm !== b.size.width_mm ||
    a.size.depth_mm !== b.size.depth_mm;
  return {
    object_id: id,
    envelope_before: a.part_spec ? [...a.part_spec.envelope] : null,
    envelope_after: b.part_spec ? [...b.part_spec.envelope] : null,
    at_before: place(a),
    at_after: place(b),
    spec_changed: specChanged,
    footprint_changed: footprintChanged,
    clearance_shortfall: footprintChanged ? pieceHasClearanceShortfall(after, b) : null,
  };
}

/** The difference of one piece's part specs between two plans (empty when either lacks it). */
export function planPartDiff(before: PlanScene, after: PlanScene, id: string): PartDiffRow[] {
  const a = before.furniture.find((f) => f.id === id);
  const b = after.furniture.find((f) => f.id === id);
  if (!a || !b || sameSpec(a.part_spec, b.part_spec)) return [];
  return diffPartSpecs(a.part_spec, b.part_spec);
}

/**
 * AHS-P03.2: runs `/parts/apply` commands for one piece and returns the new plan with the
 * code-computed difference, so the API answer and any preview show the same rows. Every command
 * must name `objectId`. Part commands run through `applyPartCommand`; `move_furniture` and
 * `rotate_furniture` run through the plan's furniture commands unchanged, only on a piece with a
 * spec, and never change the spec (so its hash stays the same). After every command the piece's
 * spec is checked again (layer 1). The plan is returned unchanged (the same object) when nothing
 * changed.
 */
export function planPartCommandsWithDiff(
  plan: PlanScene,
  objectId: string,
  commands: readonly PartApplyCommand[],
): { plan: PlanScene; diff: PartDiffRow[]; piece: PieceChange | null } {
  let next = plan;
  for (const c of commands) {
    if (commandObjectId(c) !== objectId)
      throw new PartSpecError('part.object_mismatch', 'Every command must name the same piece.');
    if (TRANSFORMS.has(c.type)) {
      const f = next.furniture.find((x) => x.id === objectId);
      if (!f) throw new FurnitureCommandError('unknown', `No piece ${objectId}.`);
      if (!f.part_spec)
        throw new PartSpecError('part.no_spec', `Piece ${f.id} has no parts; move it in the plan.`);
      const moved = applyFurnitureCommand(next, c as FurnitureCommand);
      const spec = moved.furniture.find((x) => x.id === objectId)?.part_spec;
      if (spec !== f.part_spec)
        throw new PartSpecError('part.transform_changed_spec', 'A move or turn changed the parts.');
      next = moved;
    } else next = applyPartCommand(next, c as PartCommand);
    const spec = next.furniture.find((x) => x.id === objectId)?.part_spec;
    if (spec) {
      const checked = PartSpec.safeParse(spec);
      if (!checked.success)
        throw new PartSpecError('PS-01', 'The parts no longer pass their checks.', null, [
          finding('PS-01', checked.error.issues[0]?.message ?? 'invalid part spec'),
        ]);
    }
  }
  return {
    plan: next,
    diff: planPartDiff(plan, next, objectId),
    piece: next === plan ? null : pieceChange(plan, next, objectId),
  };
}
