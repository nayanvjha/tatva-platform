import type { Lock, PlanScene } from '@tatva/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { buildHouse } from './__fixtures__/lock-plans';
import { analysePlan } from './analyse';
import { type PlanCommand } from './commands';
import { runDesign, startDesignHistory, type DesignHistory } from './design-history';
import { generatePlans } from './generate';
import { DEFAULT_BRIEF } from './language';
import { checkLocks, lockFromRef, wholeLock } from './locks';
import {
  type CommandRecipe,
  commandRecipeArb,
  fcOptions,
  resolveCommand,
} from './robustness/arbitraries';

/**
 * BF-070 property (section 15): on the fixture plans, random steps of valid commands (moves,
 * resizes, swaps, removals, plot changes and the rest of the DS-016 command union) run through
 * `runDesign` with random locks. After every accepted step, `checkLocks` on the original locks
 * finds no breach, a kept room still exists with its type and floor, and a kept plot is the plot
 * the locks were made on. Default 150 runs, seed 7070 (`PLAN_FUZZ_RUNS`, `PLAN_FUZZ_SEED` raise or
 * change them).
 */

const LOCKS_PROPERTY_SEED = 7070;
const LOCKS_PROPERTY_RUNS = 150;

const AT = '2026-11-14T10:00:00.000Z';

const generated = (() => {
  const res = generatePlans({ ...DEFAULT_BRIEF, bedrooms: 2, bathrooms: 2, extras: ['pooja'] });
  if (!res.ok) throw new Error(`The brief did not generate: ${res.reason}`);
  return res.variants.map((v) => v.scene);
})();

const FIXTURES: readonly PlanScene[] = [buildHouse(), buildHouse(undefined, null), ...generated];

/** Which locks to make: a room lock, a size lock, the outer walls, the plot. */
interface LockPick {
  room: number | null;
  size: number | null;
  walls: boolean;
  plot: boolean;
}
const lockPlanArb: fc.Arbitrary<LockPick> = fc.record({
  room: fc.option(fc.nat(), { nil: null }),
  size: fc.option(fc.nat(), { nil: null }),
  walls: fc.boolean(),
  plot: fc.boolean(),
});

function makeLocks(plan: PlanScene, pick: LockPick): Lock[] {
  const locks: Lock[] = [];
  const room = (n: number, size: boolean) => {
    const r = plan.rooms[n % plan.rooms.length]!;
    const made = lockFromRef(plan, { id: r.id }, null, {
      id: `lock-${locks.length + 1}`,
      created_at: AT,
      size_only: size,
    });
    if (made.ok) locks.push(made.lock);
  };
  if (pick.room !== null && plan.rooms.length) room(pick.room, false);
  if (pick.size !== null && plan.rooms.length) room(pick.size, true);
  if (pick.walls)
    locks.push(wholeLock('outer_walls', null, { id: `lock-${locks.length + 1}`, created_at: AT }));
  if (pick.plot)
    locks.push(wholeLock('plot', null, { id: `lock-${locks.length + 1}`, created_at: AT }));
  return locks;
}

/** Room area on its floor, or null when open (an independent check of "the outline did not move"). */
function area(plan: PlanScene, roomId: string): number | null {
  const room = plan.rooms.find((r) => r.id === roomId);
  if (!room) return null;
  const g = analysePlan(plan, room.level_id).rooms.find((r) => r.room.id === roomId);
  return g?.polygon ? g.area_mm2 : null;
}

describe('locks property (BF-070)', () => {
  it(`random steps never break a lock (${LOCKS_PROPERTY_RUNS} runs, seed ${LOCKS_PROPERTY_SEED})`, () => {
    let accepted = 0;
    let refused = 0;
    fc.assert(
      fc.property(
        fc.constantFrom(...FIXTURES),
        lockPlanArb,
        fc.array(fc.array(commandRecipeArb, { minLength: 1, maxLength: 3 }), {
          minLength: 1,
          maxLength: 12,
        }),
        (start, pick, steps: CommandRecipe[][]) => {
          const locks = makeLocks(start, pick);
          let h: DesignHistory = startDesignHistory(start, locks);
          for (const recipes of steps) {
            const before = h.present.plan;
            // Ids are picked against the plan as it stands, so most commands hit real elements.
            const commands: PlanCommand[] = recipes.map((rc) => resolveCommand(before, rc));
            const r = runDesign(h, { commands, lock_changes: [] });
            if (!r.ok) {
              refused++;
              expect(h.present.plan).toBe(before);
              continue;
            }
            accepted++;
            h = r.history;
            const after = h.present.plan;
            expect(checkLocks(before, after, locks)).toEqual([]);
            for (const l of locks) {
              if (l.kind === 'plot') {
                expect(after.plot).toEqual(start.plot);
                expect(after.site ?? null).toEqual(start.site ?? null);
              }
              if (l.kind !== 'room' && l.kind !== 'room_size') continue;
              const was = before.rooms.find((x) => x.id === l.room_id);
              if (!was) continue;
              const now = after.rooms.find((x) => x.id === l.room_id);
              expect(now, `${l.label} kept`).toBeDefined();
              if (l.kind === 'room') {
                expect(now!.type).toBe(was.type);
                expect(now!.level_id).toBe(was.level_id);
                const a0 = area(before, was.id);
                const a1 = area(after, was.id);
                if (a0 !== null) expect(Math.abs((a1 ?? -1e12) - a0)).toBeLessThan(50_000);
              }
            }
          }
        },
      ),
      fcOptions(LOCKS_PROPERTY_SEED, LOCKS_PROPERTY_RUNS),
    );
    // Not vacuous: some steps went through, and some were refused.
    expect(accepted).toBeGreaterThan(0);
    expect(refused).toBeGreaterThan(0);
  }, 120_000);
});
