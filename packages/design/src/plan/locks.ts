import {
  Lock,
  LOCKS_MAX,
  type LockZone,
  type PlanRoom,
  type PlanScene,
  type RoomRef,
} from '@tatva/contracts';
import type { Point } from '../geometry';
import { analysePlan, type PlanAnalysis, simplify } from './analyse';
import type { PlanCommand } from './commands';
import {
  capitalType,
  resolveRoomRef,
  ROOM_TYPE_WORDS,
  type RoomRefResult,
  roomZone,
  LOCK_ZONE_WORDS,
} from './refs';
import { SITE_COMMAND_TYPES } from './site';

/**
 * BF-070 locks (D-BF-0701, D-BF-0703, D-BF-0708; REVIEW): things the person asked Tatva to keep,
 * as data checked by the engine (spec `11` section 2). Pure functions; no coordinate is stored in
 * a lock. Meanings (tolerances are Tatva estimates):
 * - `room`: the room still exists on the same floor, keeps its type, and its outline does not move
 *   (each corner within `LOCK_OUTLINE_TOLERANCE_MM`); nothing new is built inside it (its holes,
 *   such as a box of walls standing in it, stay as they were).
 * - `room_size`: the room still exists, and its width and depth each stay within
 *   `LOCK_SIZE_TOLERANCE_MM`; it may move.
 * - `outer_walls`: the outside outline of every floor stays where it is (corners within
 *   `LOCK_OUTLINE_TOLERANCE_MM`): no outer wall removed or moved, no room grown past it. Doors and
 *   windows in outer walls may still change.
 * - `plot`: the plot and the site do not change, and no plot or site command runs (true north is
 *   not the plot: `set_north` may still run, D-BF-0701).
 */

/** Each outline corner may move this much and still count as kept (an estimate). */
export const LOCK_OUTLINE_TOLERANCE_MM = 1;
/** A kept size's width and depth may change this much (an estimate). */
export const LOCK_SIZE_TOLERANCE_MM = 10;

export type LockBreachKind =
  'moved' | 'removed' | 'changed' | 'resized' | 'outer_walls' | 'plot' | 'not_found' | 'ambiguous';

export interface LockBreach {
  lock_id: string;
  kind: LockBreachKind;
  /** A plain sentence for the person ("This would move the Pooja room, which you asked to keep."). */
  message: string;
}

/** A lock change from one turn: add a lock, or stop keeping one. */
export type LockChange = { op: 'add'; lock: Lock } | { op: 'remove'; lock_id: string };

// ---------------------------------------------------------------------------------------------
// Words

/** The room as a noun: its name, with "room" after a bare "Pooja" ("Pooja room"). */
export function roomNoun(room: Pick<PlanRoom, 'name' | 'type'>): string {
  const name = room.name.trim().replace(/\s+/g, ' ');
  if (room.type === 'pooja' && /^(pooja|puja|mandir)$/i.test(name)) return `${name} room`;
  return name || capitalType(room.type);
}

/** "the Pooja room", but "Bedroom 2" (a name ending in a number takes no "the"). */
export function theRoom(room: Pick<PlanRoom, 'name' | 'type'>): string {
  const noun = roomNoun(room);
  return /\d$/.test(noun) ? noun : `the ${noun}`;
}

/** The plain label of a lock (spec `06` section 6). */
export function lockLabel(kind: Lock['kind'], room?: Pick<PlanRoom, 'name' | 'type'>): string {
  switch (kind) {
    case 'room':
      return `Keep ${theRoom(room ?? { name: '', type: 'other' })}`;
    case 'room_size':
      return `Keep the size of ${theRoom(room ?? { name: '', type: 'other' })}`;
    case 'outer_walls':
      return 'Keep the outside walls';
    case 'plot':
      return 'Keep the plot as it is';
  }
}

/** The thing a lock keeps, as words after "Keep": "the Pooja room", "the size of Bedroom 2". */
function keptWords(lock: Lock): string {
  const m = /^Keep (.+)$/.exec(lock.label);
  if (m) return m[1]!;
  return lock.room_type ? `the ${ROOM_TYPE_WORDS[lock.room_type]}` : 'this';
}

/** The kept room as words, from the label ("the Pooja room", "Bedroom 2"). */
function keptRoomWords(lock: Lock): string {
  const w = keptWords(lock);
  return w.replace(/^the size of /, '');
}

const cap1 = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1) : s);

/** The lock in words for the current plan: the label with the room's current name. */
export function describeLock(lock: Lock, plan: PlanScene): string {
  if (lock.kind === 'room' || lock.kind === 'room_size') {
    const room = plan.rooms.find((r) => r.id === lock.room_id);
    if (room) return lockLabel(lock.kind, room);
  }
  return lock.label;
}

/** The question a `remove_lock` proposal asks: "Stop keeping the Pooja room?" */
export function removeLockQuestion(lock: Lock, plan: PlanScene): string {
  const label = describeLock(lock, plan);
  const m = /^Keep (.+)$/.exec(label);
  return `Stop keeping ${m ? m[1] : 'this'}?`;
}

/**
 * Locks whose room is no longer in the plan (for example after an undo outside the design history):
 * "The Pooja room you asked to keep is no longer in the plan." The lock is kept until the person
 * removes it; `checkLocks` does not block steps for it.
 */
export function lockNotices(plan: PlanScene, locks: readonly Lock[]): LockBreach[] {
  return locks.flatMap((lock) =>
    (lock.kind === 'room' || lock.kind === 'room_size') &&
    !plan.rooms.some((r) => r.id === lock.room_id)
      ? [
          {
            lock_id: lock.id,
            kind: 'not_found' as const,
            message: `${cap1(keptRoomWords(lock))} you asked to keep is no longer in the plan.`,
          },
        ]
      : [],
  );
}

// ---------------------------------------------------------------------------------------------
// Making locks

export interface LockOptions {
  id: string;
  /** ISO time, UTC (`2026-11-14T10:00:00.000Z`). */
  created_at: string;
  /** Keep the size only: the room may move (`room_size`). */
  size_only?: boolean;
  selection?: readonly string[];
  level_id?: string | null;
}

export type LockFromRefResult = { ok: true; lock: Lock } | Exclude<RoomRefResult, { ok: true }>;

const quoteOf = (q: string | null) => {
  const t = q?.trim().replace(/\s+/g, ' ').slice(0, 120) ?? '';
  return t || null;
};

/**
 * A room lock from a reference (through `resolveRoomRef`, the one resolver): it stores the room's
 * id, type, compass zone and floor, so it survives new room ids after `regenerate` (D-BF-0708).
 * A reference that fits more than one room returns the question, never a lock.
 */
export function lockFromRef(
  plan: PlanScene,
  ref: RoomRef,
  quote: string | null,
  opts: LockOptions,
): LockFromRefResult {
  const found = resolveRoomRef(plan, ref, opts.selection ?? [], {
    level_id: opts.level_id ?? null,
  });
  if (!found.ok) return found;
  const room = plan.rooms.find((r) => r.id === found.room_id)!;
  const kind = opts.size_only ? 'room_size' : 'room';
  const lock = Lock.parse({
    id: opts.id,
    kind,
    room_id: room.id,
    room_type: room.type,
    zone: roomZone(plan, room.id),
    level_id: room.level_id,
    label: lockLabel(kind, room),
    quote: quoteOf(quote),
    created_at: opts.created_at,
  });
  return { ok: true, lock };
}

/** An `outer_walls` or `plot` lock. */
export function wholeLock(
  kind: 'outer_walls' | 'plot',
  quote: string | null,
  opts: Pick<LockOptions, 'id' | 'created_at'>,
): Lock {
  return Lock.parse({
    id: opts.id,
    kind,
    label: lockLabel(kind),
    quote: quoteOf(quote),
    created_at: opts.created_at,
  });
}

/** A lock id not used by `locks`: `lock-1`, `lock-2`, ... */
export function nextLockId(locks: readonly Lock[]): string {
  const used = new Set(locks.map((l) => l.id));
  for (let i = 1; ; i++) if (!used.has(`lock-${i}`)) return `lock-${i}`;
}

/** Applies lock changes in order; throws a plain `Error` for an unknown id, a repeat or too many. */
export function applyLockChanges(locks: readonly Lock[], changes: readonly LockChange[]): Lock[] {
  let out = [...locks];
  for (const c of changes) {
    if (c.op === 'remove') {
      if (!out.some((l) => l.id === c.lock_id)) throw new Error('Tatva is not keeping that.');
      out = out.filter((l) => l.id !== c.lock_id);
    } else {
      if (out.some((l) => l.id === c.lock.id)) throw new Error('That lock is already kept.');
      if (out.length >= LOCKS_MAX)
        throw new Error(`You can keep up to ${LOCKS_MAX} things at once. Stop keeping one first.`);
      out.push(Lock.parse(c.lock));
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Geometry (inside this file only; nothing here leaves as a coordinate)

/** Per-floor analyses of one plan, made once each. */
class Analyses {
  private cache = new Map<string, PlanAnalysis>();
  constructor(readonly plan: PlanScene) {}
  of(levelId: string): PlanAnalysis {
    let an = this.cache.get(levelId);
    if (!an) {
      an = analysePlan(this.plan, levelId);
      this.cache.set(levelId, an);
    }
    return an;
  }
}

const near = (a: Point, b: Point, tol: number) => Math.hypot(a.x - b.x, a.y - b.y) <= tol;

/** Two outlines are the same shape in the same place: every corner of each is within `tol` of a
 * corner of the other, once straight-through points are dropped. */
function sameOutline(a: readonly Point[], b: readonly Point[], tol: number): boolean {
  const sa = simplify([...a]);
  const sb = simplify([...b]);
  if (sa.length !== sb.length) return false;
  return (
    sa.every((p) => sb.some((q) => near(p, q, tol))) &&
    sb.every((p) => sa.some((q) => near(p, q, tol)))
  );
}

function roomOutline(an: PlanAnalysis, roomId: string): Point[] | null {
  const g = an.rooms.find((r) => r.room.id === roomId);
  return g?.polygon && g.polygon.length >= 3 ? g.polygon : null;
}

function roomHoles(an: PlanAnalysis, roomId: string): Point[][] {
  return an.rooms.find((r) => r.room.id === roomId)?.holes ?? [];
}

/** Each outline in `a` matches a different outline in `b`, and there are as many. */
function sameOutlines(a: readonly Point[][], b: readonly Point[][]): boolean {
  if (a.length !== b.length) return false;
  const used = new Set<number>();
  return a.every((p) => {
    const i = b.findIndex((q, k) => !used.has(k) && sameOutline(p, q, LOCK_OUTLINE_TOLERANCE_MM));
    if (i < 0) return false;
    used.add(i);
    return true;
  });
}

/** Width and depth of a room's outline on the drawing (its bounding box), or null if open. */
function roomSpan(an: PlanAnalysis, roomId: string): { w: number; d: number } | null {
  const poly = roomOutline(an, roomId);
  if (!poly) return null;
  const xs = poly.map((p) => p.x);
  const ys = poly.map((p) => p.y);
  return { w: Math.max(...xs) - Math.min(...xs), d: Math.max(...ys) - Math.min(...ys) };
}

function sameSpan(a: { w: number; d: number }, b: { w: number; d: number }): boolean {
  return (
    Math.abs(a.w - b.w) <= LOCK_SIZE_TOLERANCE_MM && Math.abs(a.d - b.d) <= LOCK_SIZE_TOLERANCE_MM
  );
}

/** The outside outlines of one floor, before and after, are the same. */
function sameOuterWalls(before: Analyses, after: Analyses, levelId: string): boolean {
  return sameOutlines(
    before.of(levelId).outlines.map((o) => o.polygon),
    after.of(levelId).outlines.map((o) => o.polygon),
  );
}

const samePlot = (a: PlanScene, b: PlanScene) =>
  JSON.stringify(a.plot) === JSON.stringify(b.plot) &&
  JSON.stringify(a.site ?? null) === JSON.stringify(b.site ?? null);

/** Command types a `plot` lock refuses whatever they would change (D-BF-0701). */
export const PLOT_LOCK_COMMANDS: ReadonlySet<PlanCommand['type']> = new Set<PlanCommand['type']>([
  'set_plot',
  'clear_plot',
  ...[...SITE_COMMAND_TYPES].filter((t) => t !== 'set_north'),
]);

const PLOT_MESSAGE = 'This would change the plot, which you asked to keep.';
const WALLS_MESSAGE = 'This would change the outside walls, which you asked to keep.';

/** The commands of a step that a `plot` lock refuses. */
export function plotLockBreaches(
  commands: readonly PlanCommand[],
  locks: readonly Lock[],
): LockBreach[] {
  if (!commands.some((c) => PLOT_LOCK_COMMANDS.has(c.type))) return [];
  return locks
    .filter((l) => l.kind === 'plot')
    .map((l) => ({ lock_id: l.id, kind: 'plot' as const, message: PLOT_MESSAGE }));
}

// ---------------------------------------------------------------------------------------------
// Checking

/**
 * The locks a change from `before` to `after` breaks, each with a plain sentence. A room lock
 * whose room is not in `before` is not checked (see `lockNotices`).
 */
export function checkLocks(
  before: PlanScene,
  after: PlanScene,
  locks: readonly Lock[],
): LockBreach[] {
  if (!locks.length || before === after) return [];
  const ab = new Analyses(before);
  const aa = new Analyses(after);
  const out: LockBreach[] = [];
  const breach = (lock: Lock, kind: LockBreachKind, message: string) =>
    out.push({ lock_id: lock.id, kind, message });
  for (const lock of locks) {
    switch (lock.kind) {
      case 'room':
      case 'room_size': {
        const rb = before.rooms.find((r) => r.id === lock.room_id);
        if (!rb) break;
        const ra = after.rooms.find((r) => r.id === lock.room_id);
        const name = theRoom(rb);
        if (!ra) {
          breach(lock, 'removed', `This would remove ${name}, which you asked to keep.`);
          break;
        }
        if (lock.kind === 'room') {
          if (ra.type !== rb.type || ra.level_id !== rb.level_id) {
            breach(lock, 'changed', `This would change ${name}, which you asked to keep.`);
            break;
          }
          const pb = roomOutline(ab.of(rb.level_id), rb.id);
          const pa = roomOutline(aa.of(ra.level_id), ra.id);
          // The outline and anything standing inside it (a hole: a new room or a box of walls).
          const moved = pb
            ? pa === null || !sameOutline(pb, pa, LOCK_OUTLINE_TOLERANCE_MM)
            : pa !== null ||
              !near(
                { x: rb.anchor.x_mm, y: rb.anchor.y_mm },
                { x: ra.anchor.x_mm, y: ra.anchor.y_mm },
                LOCK_OUTLINE_TOLERANCE_MM,
              );
          // Something new built inside it (a hole: a new room or a box of walls) changes it too.
          const builtIn =
            !moved &&
            pb !== null &&
            !sameOutlines(
              roomHoles(ab.of(rb.level_id), rb.id),
              roomHoles(aa.of(ra.level_id), ra.id),
            );
          if (moved) breach(lock, 'moved', `This would move ${name}, which you asked to keep.`);
          else if (builtIn)
            breach(lock, 'changed', `This would change ${name}, which you asked to keep.`);
        } else {
          const sb = roomSpan(ab.of(rb.level_id), rb.id);
          if (!sb) break;
          const sa = roomSpan(aa.of(ra.level_id), ra.id);
          if (!sa || !sameSpan(sb, sa))
            breach(
              lock,
              'resized',
              `This would change the size of ${name}, which you asked to keep.`,
            );
        }
        break;
      }
      case 'outer_walls': {
        const levels = new Set(after.levels.map((l) => l.id));
        const kept = before.levels.every((l) =>
          levels.has(l.id) ? sameOuterWalls(ab, aa, l.id) : !ab.of(l.id).outlines.length,
        );
        if (!kept) breach(lock, 'outer_walls', WALLS_MESSAGE);
        break;
      }
      case 'plot':
        if (!samePlot(before, after)) breach(lock, 'plot', PLOT_MESSAGE);
        break;
    }
  }
  return out;
}

/**
 * Locks against a newly generated option whose room ids differ (D-BF-0708). A `room` or
 * `room_size` lock matches the one room with the same type on the same floor in the same zone (or,
 * when the zone is `unknown`, the only room of that type on that floor). A `room_size` lock then
 * checks width and depth against the room in `before`; a `room` lock checks type and zone only,
 * since the outline is new by design. No match, or more than one, is a breach. `outer_walls` and
 * `plot` are checked as in `checkLocks`. `rebound` holds the locks with the option's room ids, for
 * the option the person picks.
 */
export function checkLocksAcrossRegenerate(
  locks: readonly Lock[],
  before: PlanScene,
  option: PlanScene,
): { rebound: Lock[]; breaches: LockBreach[] } {
  const ab = new Analyses(before);
  const ao = new Analyses(option);
  const breaches: LockBreach[] = [];
  const rebound: Lock[] = [];
  for (const lock of locks) {
    if (lock.kind === 'outer_walls' || lock.kind === 'plot') {
      breaches.push(...checkLocks(before, option, [lock]));
      rebound.push(lock);
      continue;
    }
    const type = lock.room_type!;
    const zone: LockZone = lock.zone!;
    const rb = before.rooms.find((r) => r.id === lock.room_id);
    const noun = rb ? roomNoun(rb) : capitalType(type);
    const where = zone === 'unknown' ? '' : ` in the ${LOCK_ZONE_WORDS[zone]}`;
    const sameType = option.rooms.filter((r) => r.type === type && r.level_id === lock.level_id);
    const matches =
      zone === 'unknown'
        ? sameType
        : sameType.filter((r) => roomZone(option, r.id, ao.of(r.level_id)) === zone);
    if (matches.length !== 1) {
      breaches.push({
        lock_id: lock.id,
        kind: matches.length ? 'ambiguous' : 'removed',
        message: matches.length
          ? `This layout has more than one ${noun}${where}, so Tatva cannot tell which one to keep.`
          : `This layout has no ${noun}${where}, which you asked to keep.`,
      });
      rebound.push(lock);
      continue;
    }
    const m = matches[0]!;
    if (lock.kind === 'room_size' && rb) {
      const sb = roomSpan(ab.of(rb.level_id), rb.id);
      const so = roomSpan(ao.of(m.level_id), m.id);
      if (sb && (!so || !sameSpan(sb, so)))
        breaches.push({
          lock_id: lock.id,
          kind: 'resized',
          message: `This layout changes the size of ${theRoom(rb)}, which you asked to keep.`,
        });
    }
    rebound.push(Lock.parse({ ...lock, room_id: m.id }));
  }
  return { rebound, breaches };
}
