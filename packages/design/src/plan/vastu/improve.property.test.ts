import type { Facing, Lock, PlanScene } from '@tatva/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { engineFindings, isHardFinding } from '../hard-checks';
import { checkLocks, lockFromRef } from '../locks';
import { validatePlan } from '../validate';
import { CELL4, MISPLACED, room4, vastuHome } from './__fixtures__/edit-plans';
import { improveVastu, vastuMatchScore } from './improve';

/**
 * BF-194 properties (fast-check): for random homes (the nine test rooms shuffled over the nine
 * cells, a random facing, random rooms kept), `improveVastu` either returns no commands or
 * choices that keep every hard check passing, break no lock and never lower the Vastu match; the
 * same input gives the same result. Runs are few because each search runs the full checks.
 */

const RUNS = Math.min(Number(process.env.PLAN_FUZZ_RUNS ?? 20), 40);
const CELLS = Object.keys(CELL4);
const FACINGS: Facing[] = ['north', 'east', 'south', 'west'];

const homeArb = fc.record({
  order: fc.shuffledSubarray(CELLS, { minLength: 9, maxLength: 9 }),
  facing: fc.constantFrom(...FACINGS),
  keep: fc.subarray([0, 1, 2, 3, 4, 5, 6, 7, 8], { maxLength: 2 }),
});

const key = (f: { rule_id: string; element_ids: string[] }) =>
  `${f.rule_id}|${[...f.element_ids].sort().join(',')}`;
const hard = (p: PlanScene) =>
  [...validatePlan(p), ...engineFindings(p)].filter(isHardFinding).map(key);

describe('BF-194 improveVastu properties', () => {
  it('no Important issue, no broken lock, never a lower Vastu match; repeatable', () => {
    fc.assert(
      fc.property(homeArb, ({ order, facing, keep }) => {
        const rooms = MISPLACED.map((r, i) => room4(r.name, r.type, order[i]!));
        const plan = vastuHome(rooms, { facing });
        const locks: Lock[] = keep.map((i, n) => {
          const made = lockFromRef(plan, { id: plan.rooms[i]!.id }, 'keep', {
            id: `lock-${n + 1}`,
            created_at: '2026-11-16T00:00:00.000Z',
            size_only: false,
          });
          if (!made.ok) throw new Error('lock');
          return made.lock;
        });
        const req = { vastu_mode: 'follow' as const, facing };
        const a = improveVastu(plan, req, { scope: 'plan' }, { locks, budget_ms: 60_000 });
        const b = improveVastu(plan, req, { scope: 'plan' }, { locks, budget_ms: 60_000 });
        expect(b.kind).toBe(a.kind);
        if (a.kind !== 'proposal' || b.kind !== 'proposal') return;
        expect(b.choices.map((c) => c.commands)).toEqual(a.choices.map((c) => c.commands));
        const had = new Set(hard(plan));
        const score0 = vastuMatchScore(a.before.results);
        for (const c of a.choices) {
          expect(c.commands.length).toBeGreaterThan(0);
          expect(hard(c.after).filter((k) => !had.has(k))).toEqual([]);
          expect(checkLocks(plan, c.after, locks)).toEqual([]);
          for (const l of locks) expect(c.rooms).not.toContain(l.room_id);
          expect(vastuMatchScore(c.report.results)).toBeGreaterThan(score0);
        }
      }),
      { numRuns: RUNS, seed: 194 },
    );
  }, 120_000);
});
