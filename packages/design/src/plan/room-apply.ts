import type { DesignSceneAny, PlanRoomLinkBase, PlanScene } from '@tatva/contracts';
import { applyPlanCommands, type PlanCommand } from './commands';
import { projectPlanRoom, reconcilePlanRoom, type RoomLinkDifference } from './room-link';

/**
 * EC-012 stage 2 (ADR 0009 point 3): room designer edits written to the plan, only when the person
 * asks and only after they have seen the list (D-EC-1206). Each change is turned into plan commands,
 * applied, and checked by projecting the room again: a change is kept only when the plan room then
 * reads exactly what the room designer holds and nothing else in that room moved. Anything that
 * cannot be written that way is skipped with a plain reason and stays a difference to review.
 * Data only: the inputs are not changed.
 */

export type RoomApplySkipReason =
  'changed_in_plan' | 'conflict' | 'not_supported' | 'plan_refused' | 'plan_room_unavailable';

export interface RoomApplySkip {
  difference: RoomLinkDifference;
  reason: RoomApplySkipReason;
  message: string;
}

export interface RoomApplyResult {
  /** The plan with the applied changes; the input plan when nothing applied. */
  plan: PlanScene;
  applied: RoomLinkDifference[];
  skipped: RoomApplySkip[];
  /** The link base with each applied value moved to the room's value. */
  base: PlanRoomLinkBase;
  /** Names of other rooms whose size changed because a shared wall moved. */
  neighbours_changed: string[];
}

const TOL = 1;
const same = (a: number, b: number) => Math.abs(a - b) <= TOL;

const SKIP_TEXT: Record<RoomApplySkipReason, string> = {
  changed_in_plan: 'Changed in the plan, not in the room designer; nothing to send.',
  conflict:
    'Changed in both places to different values. Pick the value you want in Plan Studio or the room designer first.',
  not_supported: 'This kind of change is made in Plan Studio for now.',
  plan_refused:
    'The plan could not take this change without moving other walls. Make it in Plan Studio.',
  plan_room_unavailable: 'The room is no longer in the plan in a shape the room designer can hold.',
};

function skip(difference: RoomLinkDifference, reason: RoomApplySkipReason): RoomApplySkip {
  return { difference, reason, message: SKIP_TEXT[reason] };
}

function projected(plan: PlanScene, base: PlanRoomLinkBase): PlanRoomLinkBase | null {
  const p = projectPlanRoom(plan, base.room_id, { planVersion: base.plan_version });
  return p.ok ? p.base : null;
}

function tryCommands(plan: PlanScene, cs: PlanCommand[]): PlanScene | null {
  try {
    return applyPlanCommands(plan, cs);
  } catch {
    return null;
  }
}

/** Everything in a projected room except the one field being changed, as a comparable string. */
function restOf(b: PlanRoomLinkBase, field: string): string {
  const copy: Record<string, unknown> = { ...b, plan_version: null, engine: '', states: {} };
  if (field === 'width' || field === 'depth') {
    delete copy[`${field}_mm`];
  } else {
    const [, id, prop] = field.split(':');
    copy.openings = b.openings.map((o) => (o.id === id ? { ...o, [`${prop}_mm`]: 0 } : o));
  }
  return JSON.stringify(copy);
}

/**
 * A moved side or a resized opening can shift where other openings sit along their wall (the plan
 * keeps an opening's centre from the wall's start). Each opening that drifted is put back where the
 * room held it, by the same tried-and-checked offset change. Null when one cannot be put back.
 */
function restoreOffsets(
  plan: PlanScene,
  base: PlanRoomLinkBase,
  want: PlanRoomLinkBase,
  skipKey: string,
): PlanScene | null {
  let next = plan;
  for (const o of want.openings) {
    const key = `opening:${o.id}:offset`;
    if (key === skipKey) continue;
    const now = projected(next, base);
    const cur = now?.openings.find((x) => x.id === o.id);
    if (!now || !cur) return null;
    if (same(cur.offset_mm, o.offset_mm)) continue;
    let fixed: PlanScene | null = null;
    for (const cs of candidates(next, base.room_id, key, cur.offset_mm, o.offset_mm)) {
      const tried = tryCommands(next, cs);
      const after = tried ? projected(tried, base) : null;
      const got = after?.openings.find((x) => x.id === o.id);
      if (got && same(got.offset_mm, o.offset_mm)) {
        fixed = tried;
        break;
      }
    }
    if (!fixed) return null;
    next = fixed;
  }
  return next;
}

function readField(b: PlanRoomLinkBase, key: string): number | null {
  if (key === 'width') return b.width_mm;
  if (key === 'depth') return b.depth_mm;
  const [, id, prop] = key.split(':');
  const o = b.openings.find((x) => x.id === id);
  if (!o) return null;
  const v = (o as unknown as Record<string, unknown>)[`${prop}_mm`];
  return typeof v === 'number' ? v : null;
}

function writeField(b: PlanRoomLinkBase, key: string, value: number): PlanRoomLinkBase {
  if (key === 'width') return { ...b, width_mm: value };
  if (key === 'depth') return { ...b, depth_mm: value };
  const [, id, prop] = key.split(':');
  return {
    ...b,
    openings: b.openings.map((o) => (o.id === id ? { ...o, [`${prop}_mm`]: value } : o)),
  };
}

/** Plan command candidates that may move `key` from `now` to `target`. */
function candidates(
  plan: PlanScene,
  roomId: string,
  key: string,
  now: number,
  target: number,
): PlanCommand[][] {
  const d = target - now;
  if (key === 'width' || key === 'depth') {
    const sides = key === 'width' ? (['east', 'west'] as const) : (['south', 'north'] as const);
    return sides.flatMap((side) => [
      [{ type: 'move_room_side', id: roomId, side, delta_mm: d }],
      [{ type: 'move_room_side', id: roomId, side, delta_mm: -d }],
    ]);
  }
  const [, id, prop] = key.split(':');
  const opening = plan.openings.find((o) => o.id === id);
  if (!opening) return [];
  if (prop === 'offset') {
    // The room offset runs along the room side and the plan offset along the wall: the same line,
    // in either direction. Both directions are tried and the projection decides.
    return [d, -d]
      .map((x) => opening.offset_mm + x)
      .filter((v) => v >= 0)
      .map((v) => [{ type: 'update_opening', id: id!, patch: { offset_mm: v } }]);
  }
  const field = `${prop}_mm` as 'width_mm' | 'height_mm' | 'sill_mm';
  return [[{ type: 'update_opening', id: id!, patch: { [field]: target } }]];
}

const SUPPORTED = /^(width|depth|opening:[^:]+:(offset|width|height|sill))$/;

function roomAreas(plan: PlanScene, skipId: string): Map<string, { name: string; key: string }> {
  const out = new Map<string, { name: string; key: string }>();
  for (const r of plan.rooms) {
    if (r.id === skipId) continue;
    const p = projectPlanRoom(plan, r.id);
    out.set(r.id, {
      name: r.name,
      key: p.ok ? `${p.base.width_mm}x${p.base.depth_mm}` : JSON.stringify(r),
    });
  }
  return out;
}

export function applyRoomChangesToPlan(input: {
  base: PlanRoomLinkBase;
  plan: PlanScene;
  scene: DesignSceneAny;
}): RoomApplyResult {
  const report = reconcilePlanRoom(input);
  const result: RoomApplyResult = {
    plan: input.plan,
    applied: [],
    skipped: [],
    base: input.base,
    neighbours_changed: [],
  };
  if (report.status === 'plan_room_unavailable') {
    result.skipped = report.differences.map((d) => skip(d, 'plan_room_unavailable'));
    return result;
  }
  let plan = input.plan;
  let base = input.base;
  for (const d of report.differences) {
    if (d.changed_in === 'plan') {
      result.skipped.push(skip(d, 'changed_in_plan'));
      continue;
    }
    if (d.changed_in === 'both') {
      // To the same value: nothing to send, and the base can follow.
      if (typeof d.plan === 'number' && typeof d.room === 'number' && same(d.plan, d.room)) {
        if (SUPPORTED.test(d.key)) base = writeField(base, d.key, d.room);
        continue;
      }
      result.skipped.push(skip(d, 'conflict'));
      continue;
    }
    if (!SUPPORTED.test(d.key) || typeof d.room !== 'number') {
      result.skipped.push(skip(d, 'not_supported'));
      continue;
    }
    const target = d.room;
    const before = projected(plan, base);
    const now = before ? readField(before, d.key) : null;
    if (!before || now === null) {
      result.skipped.push(skip(d, 'plan_refused'));
      continue;
    }
    let done: PlanScene | null = null;
    for (const cs of candidates(plan, base.room_id, d.key, now, target)) {
      const tried = tryCommands(plan, cs);
      if (!tried) continue;
      const next = restoreOffsets(tried, base, before, d.key);
      if (!next) continue;
      const after = projected(next, base);
      if (!after) continue;
      const got = readField(after, d.key);
      if (got === null || !same(got, target)) continue;
      if (restOf(after, d.key) !== restOf(before, d.key)) continue;
      done = next;
      break;
    }
    if (!done) {
      result.skipped.push(skip(d, 'plan_refused'));
      continue;
    }
    plan = done;
    base = writeField(base, d.key, target);
    result.applied.push(d);
  }
  if (result.applied.length > 0) {
    const was = roomAreas(input.plan, input.base.room_id);
    const now = roomAreas(plan, input.base.room_id);
    for (const [id, r] of was) {
      if (now.get(id)?.key !== r.key) result.neighbours_changed.push(r.name);
    }
    result.neighbours_changed.sort();
  }
  result.plan = plan;
  result.base = base;
  return result;
}
