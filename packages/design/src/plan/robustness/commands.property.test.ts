import { PlanScene } from '@tatva/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  applyPlanCommand,
  PLAN_HISTORY_LIMIT,
  type PlanCommand,
  PlanCommandError,
  pushPlan,
  runPlan,
  startPlanHistory,
  undoPlan,
} from '../commands';
import { generatePlans } from '../generate';
import { DEFAULT_BRIEF } from '../language';
import { createBlankPlan, planIds } from '../model';
import { itKnownBug } from './known-bugs';
import {
  angledPlanArb,
  type CommandRecipe,
  commandRecipeArb,
  commandSequenceArb,
  edgeCommandRecipeArb,
  fcOptions,
  gridPlanArb,
  resolveCommand,
} from './arbitraries';

/**
 * DS-016 properties 4.1 to 4.6 of the plan commands: random commands and random sequences of 10
 * to 50 commands from the full `PlanCommand` union (DS-013's polygon commands included), on blank,
 * generated, grid and angled plans.
 */

const generated = (() => {
  const res = generatePlans({ ...DEFAULT_BRIEF, bedrooms: 2, bathrooms: 2 });
  if (!res.ok) throw new Error(`The default brief did not generate: ${res.reason}`);
  return res.variants.map((v) => v.scene);
})();

/** Starting plans: blank, the three generated variants, a grid, an angled set. */
const startArb: fc.Arbitrary<PlanScene> = fc.oneof(
  fc.constant(createBlankPlan('Blank')),
  fc.constantFrom(...generated),
  gridPlanArb.map((g) => g.plan),
  angledPlanArb.map((g) => g.plan),
);

/** Runs a command; returns the plan, or the error it threw. */
function attempt(plan: PlanScene, c: PlanCommand): { plan: PlanScene } | { error: unknown } {
  try {
    return { plan: applyPlanCommand(plan, c) };
  } catch (error) {
    return { error };
  }
}

function describeCommand(c: PlanCommand, plan: PlanScene): string {
  return `Command ${JSON.stringify(c)}\nPlan: ${JSON.stringify(plan)}`;
}

/** 4.2: a plan that passes the contract, or a `PlanCommandError`; nothing else. */
function checkOutcome(before: PlanScene, c: PlanCommand, out: ReturnType<typeof attempt>) {
  if ('error' in out) {
    if (!(out.error instanceof PlanCommandError))
      throw new Error(
        `A command threw ${String(out.error)}, not a PlanCommandError.\n${describeCommand(c, before)}`,
      );
    return;
  }
  const res = PlanScene.safeParse(out.plan);
  if (!res.success)
    throw new Error(
      `A command returned a plan the contract refuses: ${res.error.issues
        .slice(0, 3)
        .map((i) => `${i.path.join('.')}: ${i.message}`)
        .join('; ')}\n${describeCommand(c, before)}`,
    );
}

function noDuplicateIds(plan: PlanScene): string | null {
  const all = [
    ...plan.levels,
    ...plan.nodes,
    ...plan.walls,
    ...plan.openings,
    ...plan.rooms,
    ...plan.columns,
    ...plan.stairs,
    ...plan.voids,
    ...plan.furniture,
    ...plan.annotations,
    ...plan.dimensions,
    ...plan.layers,
  ].map((x) => x.id);
  return all.length === planIds(plan).size ? null : 'Two elements share an id.';
}

describe('plan command properties (DS-016)', () => {
  it('4.1 any command then undo gives back the plan before, step by step through a sequence', () => {
    fc.assert(
      fc.property(startArb, commandSequenceArb(), (start, recipes) => {
        let h = startPlanHistory(start);
        const states = [start];
        for (const rc of recipes) {
          const c = resolveCommand(h.present, rc);
          let next;
          try {
            next = runPlan(h, c);
          } catch {
            continue;
          }
          if (next !== h) {
            expect(undoPlan(next).present).toEqual(h.present);
            states.push(next.present);
          }
          h = next;
        }
        // Undo all the way back.
        while (h.past.length) h = undoPlan(h);
        expect(h.present).toEqual(start);
        expect(states.length - 1).toBeLessThanOrEqual(PLAN_HISTORY_LIMIT);
      }),
      fcOptions(1641, 50),
    );
  });

  it('4.2 a command returns a plan the contract accepts or throws PlanCommandError, nothing else', () => {
    fc.assert(
      fc.property(startArb, commandSequenceArb(), (start, recipes) => {
        let plan = start;
        for (const rc of recipes) {
          const c = resolveCommand(plan, rc);
          const out = attempt(plan, c);
          checkOutcome(plan, c, out);
          if ('plan' in out) plan = out.plan;
        }
      }),
      fcOptions(1642, 50),
    );
  });

  itKnownBug('BUG-06', '4.2 with edge values (the sheet edge and beyond) as well', () => {
    fc.assert(
      fc.property(startArb, commandSequenceArb(10, 50, edgeCommandRecipeArb), (start, recipes) => {
        let plan = start;
        for (const rc of recipes) {
          const c = resolveCommand(plan, rc);
          const out = attempt(plan, c);
          checkOutcome(plan, c, out);
          if ('plan' in out) plan = out.plan;
        }
      }),
      fcOptions(1648, 50),
    );
  });

  it('4.3 a thrown command leaves the history and the plan unchanged', () => {
    fc.assert(
      fc.property(startArb, commandSequenceArb(), (start, recipes) => {
        let h = startPlanHistory(start);
        for (const rc of recipes) {
          const c = resolveCommand(h.present, rc);
          const snapshot = structuredClone(h);
          try {
            h = runPlan(h, c);
          } catch (error) {
            if (!(error instanceof PlanCommandError)) continue; // 4.2 reports these.
            expect(h).toEqual(snapshot);
          }
        }
      }),
      fcOptions(1643, 50),
    );
  });

  it('4.4 set_wall_source with site_verified always throws', () => {
    fc.assert(
      fc.property(startArb, fc.array(fc.nat(), { maxLength: 4 }), (plan, picks) => {
        const ids = plan.walls.length
          ? picks.map((p) => plan.walls[p % plan.walls.length]!.id)
          : ['w1'];
        expect(() =>
          applyPlanCommand(plan, { type: 'set_wall_source', ids, source: 'site_verified' }),
        ).toThrow(PlanCommandError);
      }),
      fcOptions(1644, 100),
    );
  });

  it('4.5 random sequences never produce duplicate ids', () => {
    fc.assert(
      fc.property(startArb, commandSequenceArb(), (start, recipes) => {
        let plan = start;
        for (const rc of recipes) {
          const out = attempt(plan, resolveCommand(plan, rc));
          if ('plan' in out) plan = out.plan;
          const bad = noDuplicateIds(plan);
          if (bad) throw new Error(`${bad}\nPlan: ${JSON.stringify(plan)}`);
        }
      }),
      fcOptions(1645, 50),
    );
  });

  it('4.6 a history of more than 100 steps keeps exactly 100', () => {
    fc.assert(
      fc.property(fc.integer({ min: 101, max: 160 }), (steps) => {
        let h = startPlanHistory(createBlankPlan('History'));
        for (let i = 0; i < steps; i++) h = runPlan(h, { type: 'set_name', name: `Step ${i}` });
        expect(h.past).toHaveLength(PLAN_HISTORY_LIMIT);
        expect(h.present.name).toBe(`Step ${steps - 1}`);
        // The oldest kept step is the one 100 before the present.
        expect(h.past[0]!.name).toBe(`Step ${steps - 1 - PLAN_HISTORY_LIMIT}`);
        // pushPlan on its own keeps the same limit.
        expect(pushPlan(h, createBlankPlan('One more')).past).toHaveLength(PLAN_HISTORY_LIMIT);
      }),
      fcOptions(1646, 20),
    );
  });

  it('single random commands on every starting plan keep 4.1 to 4.3', () => {
    fc.assert(
      fc.property(startArb, commandRecipeArb, (start, rc: CommandRecipe) => {
        const c = resolveCommand(start, rc);
        const frozen = structuredClone(start);
        const out = attempt(start, c);
        checkOutcome(start, c, out);
        // No command changes the plan it was given.
        expect(start).toEqual(frozen);
      }),
      fcOptions(1647, 200),
    );
  });
});
