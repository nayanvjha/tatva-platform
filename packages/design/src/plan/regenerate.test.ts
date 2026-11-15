import type { Lock, PlanBrief, PlanScene, RegeneratePreference } from '@tatva/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { multiFloorFixtures, regressionCases } from './benchmark';
import { generatePlansMultiFloor, generatePlansV2, seedFor } from './generate-v2';
import { generateHome, type HomeOption } from './generate-home';
import { engineFindings, isHardFinding } from './hard-checks';
import { DEFAULT_BRIEF } from './language';
import { checkLocksAcrossRegenerate, lockFromRef, wholeLock } from './locks';
import { measureOption } from './options-view';
import { roomZone } from './refs';
import {
  blockedMessage,
  LOWER_COST_FACTOR,
  preferredBrief,
  privateBedrooms,
  type RegenerateContext,
  regenerateHome,
  type RegenerateResult,
  smallerHomeCap,
  VASTU_TIE_BREAK_NOTE,
} from './regenerate';
import { emptyRequirements } from './requirements';
import { fcOptions } from './robustness/arbitraries';
import { validatePlan } from './validate';

/**
 * BF-051 (section 15): regenerate with locks and preferences. Every preference changes the options
 * in the stated way (measured), `variation` gives different but repeatable sets, no `variation`
 * gives byte-identical output, `lower_cost` options are smaller than the current design, every
 * option has zero hard findings, and the property test: random regression cases, random locks and
 * random preferences, every option keeps every lock or the answer names the blocking lock.
 */

const AT = '2026-11-15T10:00:00.000Z';
const BRIEF: PlanBrief = {
  ...DEFAULT_BRIEF,
  bedrooms: 3,
  bathrooms: 2,
  extras: ['pooja'],
  facing: 'east',
};

const firstPlan = (brief: PlanBrief = BRIEF): PlanScene => {
  const h = generateHome(brief, null, { engine: 'v2' });
  if (!h.ok) throw new Error('The test brief did not generate');
  return h.options[0]!.scene;
};
const PLAN = firstPlan();
const ctx = (over: Partial<RegenerateContext> = {}): RegenerateContext => ({
  requirements: emptyRequirements(),
  plan: PLAN,
  locks: [],
  brief: BRIEF,
  ...over,
});
const okOf = (r: RegenerateResult) => {
  if (!r.ok)
    throw new Error(`Expected new designs, got ${r.kind}: ${JSON.stringify(r).slice(0, 300)}`);
  return r;
};
const fingerprints = (os: readonly HomeOption[]) =>
  os
    .map((o) =>
      measureOption(o.scene)
        .rooms.map((r) => `${r.type}:${Math.round(r.centre.x)}:${Math.round(r.centre.y)}`)
        .sort()
        .join('|'),
    )
    .sort()
    .join('#');
const hardOf = (scene: PlanScene) =>
  [...validatePlan(scene), ...engineFindings(scene)].filter(isHardFinding);
const poojaLock = (plan: PlanScene): Lock => {
  const r = lockFromRef(plan, { type: 'pooja' }, 'keep the pooja room', {
    id: 'lock-1',
    created_at: AT,
  });
  if (!r.ok) throw new Error('No pooja room to keep');
  return r.lock;
};

describe('variation (item 2)', () => {
  it('absent or 0 leaves the seed and the output byte-identical', () => {
    const input = { brief: BRIEF, site: null };
    expect(seedFor(input, undefined)).toBe(seedFor(input));
    expect(seedFor(input, 0)).toBe(seedFor(input));
    expect(seedFor(input, 1)).not.toBe(seedFor(input));
    const a = generatePlansV2(input);
    const b = generatePlansV2(input, undefined, { variation: 0 });
    expect(JSON.stringify(b)).toBe(JSON.stringify(a));
    const mf = multiFloorFixtures()[0]!;
    const m1 = generatePlansMultiFloor({ brief: mf.brief, site: mf.site });
    const m2 = generatePlansMultiFloor({ brief: mf.brief, site: mf.site }, undefined, {
      variation: 0,
    });
    expect(JSON.stringify(m2)).toBe(JSON.stringify(m1));
  });

  it('gives different but repeatable sets (three presses, three sets)', () => {
    const sets = [1, 2, 3].map((v) =>
      okOf(regenerateHome(ctx(), { keep: [], prefer: [], variation: v })),
    );
    const again = okOf(regenerateHome(ctx(), { keep: [], prefer: [], variation: 2 }));
    expect(JSON.stringify(again.options)).toBe(JSON.stringify(sets[1]!.options));
    const prints = sets.map((s) => fingerprints(s.options));
    expect(new Set(prints).size).toBe(3);
    for (const s of sets) expect(s.variation).toBeGreaterThan(0);
  });
});

describe('regenerateHome (items 3 to 7)', () => {
  it('returns the current design first and what shaped the run', () => {
    const r = okOf(regenerateHome(ctx(), { keep: [], prefer: [], variation: 1 }));
    expect(r.current?.key).toBe('current');
    expect(r.current?.scene).toBe(PLAN);
    expect(r.changed_by).toEqual(['Another design']);
    expect(r.options.map((o) => o.key)).toEqual(['A', 'B', 'C'].slice(0, r.options.length));
    for (const o of r.options) {
      expect(hardOf(o.scene)).toEqual([]);
      expect(o.changes.length).toBeGreaterThan(0);
    }
  });

  it('bigger_living adds the large_living priority and gives a bigger living room (measured)', () => {
    expect(preferredBrief(BRIEF, ['bigger_living']).priorities).toContain('large_living');
    const best = (r: RegenerateResult) =>
      Math.max(...okOf(r).options.map((o) => measureOption(o.scene).living?.area_mm2 ?? 0));
    const plain = best(regenerateHome(ctx(), { keep: [], prefer: [], variation: 1 }));
    const bigger = best(
      regenerateHome(ctx(), { keep: [], prefer: ['bigger_living'], variation: 1 }),
    );
    expect(bigger).toBeGreaterThan(plain);
    const r = okOf(regenerateHome(ctx(), { keep: [], prefer: ['bigger_living'], variation: 1 }));
    expect(r.options[0]!.changes[0]).toMatch(
      /^Living room about \d+ sq ft bigger than your current design$/,
    );
  });

  it('more_storage adds the storage priority to the brief the options are made from', () => {
    expect(preferredBrief(BRIEF, ['more_storage']).priorities).toContain('storage');
    const r = okOf(regenerateHome(ctx(), { keep: [], prefer: ['more_storage'], variation: 1 }));
    for (const o of r.options) expect(o.scene.brief?.priorities).toContain('storage');
  });

  it('bedroom_privacy ranks by bedrooms off a passage or foyer, measured from the doors', () => {
    const r = okOf(regenerateHome(ctx(), { keep: [], prefer: ['bedroom_privacy'], variation: 2 }));
    const counts = r.options.map((o) => o.private_bedrooms);
    for (const [i, o] of r.options.entries()) expect(counts[i]).toBe(privateBedrooms(o.scene));
    expect([...counts].sort((a, b) => b - a)).toEqual(counts);
  });

  it('more_light ranks by the daylight component, highest first', () => {
    const r = okOf(regenerateHome(ctx(), { keep: [], prefer: ['more_light'], variation: 2 }));
    const daylight = r.options.map((o) => o.components.find((c) => c.key === 'daylight')!.value);
    expect([...daylight].sort((a, b) => b - a)).toEqual(daylight);
  });

  it('lower_cost: a smaller built-up area than the current design, said in square feet', () => {
    expect(LOWER_COST_FACTOR).toBe(1.25);
    expect(smallerHomeCap(BRIEF, null)).toBeGreaterThan(0);
    const r = okOf(regenerateHome(ctx(), { keep: [], prefer: ['lower_cost'], variation: 1 }));
    const now = measureOption(PLAN).built_up_mm2!;
    for (const o of r.options) {
      const built = measureOption(o.scene).built_up_mm2!;
      expect(built).toBeLessThan(now);
      expect(o.smaller_by_mm2).toBe(now - built);
      expect(o.changes[0]).toMatch(
        /^A smaller home to build: about \d+ sq ft less built-up area than your current design$/,
      );
      expect(o.changes.join(' ')).not.toMatch(/₹|\bRs\b|cheapest/i);
    }
  });

  it('vastu switches the preference on and says it only breaks ties for now', () => {
    const r = okOf(regenerateHome(ctx(), { keep: [], prefer: ['vastu'], variation: 1 }));
    expect(r.notes).toEqual([VASTU_TIE_BREAK_NOTE]);
    for (const o of r.options) expect(o.scene.brief?.vastu).toBe(true);
  });

  it('refuses a lock id the project does not have, and asks about a lock it cannot check', () => {
    expect(regenerateHome(ctx(), { keep: ['lock-9'], prefer: [] })).toEqual({
      ok: false,
      kind: 'refused',
      message: 'Tatva is not keeping that. Nothing was changed.',
    });
    const gone: Lock = { ...poojaLock(PLAN), room_id: 'room-missing' };
    const q = regenerateHome(ctx({ locks: [gone] }), { keep: ['lock-1'], prefer: [] });
    expect(q.ok).toBe(false);
    if (!q.ok && q.kind === 'question')
      expect(q.question).toBe("Which room do you mean by 'pooja room'?");
    else throw new Error('expected a question');
  });

  it('names the lock that blocked the most candidates, never dropping it', () => {
    const living = PLAN.rooms.find((r) => r.type === 'living')!;
    const size = lockFromRef(PLAN, { id: living.id }, null, {
      id: 'lock-2',
      created_at: AT,
      size_only: true,
    });
    if (!size.ok) throw new Error('no size lock');
    const r = regenerateHome(ctx({ locks: [size.lock] }), {
      keep: [],
      prefer: ['bigger_living'],
      variation: 1,
    });
    expect(r.ok).toBe(false);
    if (r.ok || r.kind !== 'blocked') throw new Error('expected blocked');
    expect(r.lock_id).toBe('lock-2');
    expect(r.dropped.by_lock['lock-2']).toBeGreaterThan(0);
    expect(r.message).toBe(
      'No new layout keeps the size of the Living room and adds a bigger living room. You could let the size of the Living room change.',
    );
    const walls = wholeLock('outer_walls', null, { id: 'lock-3', created_at: AT });
    expect(blockedMessage(walls, PLAN, ['bigger_living'])).toBe(
      'No new layout keeps the outside walls where they are and adds a bigger living room. You could let the outside walls change.',
    );
  });

  it('outer_walls: the new options use the current outer outline as the frame', () => {
    const walls = wholeLock('outer_walls', null, { id: 'lock-3', created_at: AT });
    const r = okOf(regenerateHome(ctx({ locks: [walls] }), { keep: [], prefer: [], variation: 1 }));
    expect(r.kept).toEqual(['outside walls']);
    for (const o of r.options)
      expect(checkLocksAcrossRegenerate([walls], PLAN, o.scene).breaches).toEqual([]);
  });

  it('a plan-less run (the option cards screen) gives new designs with no current card', () => {
    const r = okOf(regenerateHome(ctx({ plan: null }), { keep: [], prefer: [], variation: 1 }));
    expect(r.current).toBeNull();
    expect(r.options.length).toBeGreaterThan(0);
  });
});

describe('keep the pooja room survives regenerate', () => {
  it('keeps a pooja room in the same zone after three regenerates and three choices', () => {
    let plan = PLAN;
    let locks: Lock[] = [poojaLock(PLAN)];
    const zone = locks[0]!.zone;
    for (const variation of [1, 2, 3]) {
      const r = okOf(
        regenerateHome(ctx({ plan, locks }), { keep: ['lock-1'], prefer: [], variation }),
      );
      const chosen = r.options[0]!;
      expect(checkLocksAcrossRegenerate(locks, plan, chosen.scene).breaches).toEqual([]);
      // Choosing stores the rebound locks: the new room id, the same type, zone and floor.
      plan = chosen.scene;
      locks = chosen.rebound;
      const room = plan.rooms.find((x) => x.id === locks[0]!.room_id)!;
      expect(room.type).toBe('pooja');
      expect(roomZone(plan, room.id)).toBe(zone);
      expect(locks[0]!.zone).toBe(zone);
    }
  });
});

// ---------------------------------------------------------------------------------------------
// Property test (`08` section 6)

const REGEN_PROPERTY_SEED = 5151;
const REGEN_PROPERTY_RUNS = 8;

const CASES = regressionCases().filter(
  (c) => c.expect.kind === 'options' && c.engine_path === 'v2',
);
const plans = new Map<number, PlanScene | null>();
const planOf = (i: number): PlanScene | null => {
  if (!plans.has(i)) {
    const c = CASES[i]!;
    const h = generateHome(c.brief, c.site, { engine: 'v2' });
    plans.set(i, h.ok ? h.options[0]!.scene : null);
  }
  return plans.get(i)!;
};

/** Outcomes, printed with `PLAN_FUZZ_REPORT=1` for the record. */
const tally: Record<string, number> = {};
const count = (k: string) => (tally[k] = (tally[k] ?? 0) + 1);

describe('regenerate property (fast-check)', () => {
  it('every option keeps every lock with zero hard findings, or the answer names the block', () => {
    fc.assert(
      fc.property(
        fc.nat({ max: CASES.length - 1 }),
        fc.record({
          room: fc.option(fc.nat(), { nil: null }),
          size: fc.boolean(),
          walls: fc.boolean(),
        }),
        fc.uniqueArray(
          fc.constantFrom<RegeneratePreference>(
            'bigger_living',
            'more_storage',
            'bedroom_privacy',
            'lower_cost',
            'more_light',
            'vastu',
          ),
          { maxLength: 3 },
        ),
        fc.integer({ min: 1, max: 50 }),
        (ci, pick, prefer, variation) => {
          const plan = planOf(ci);
          if (!plan) return;
          const c = CASES[ci]!;
          const locks: Lock[] = [];
          if (pick.room !== null) {
            const room = plan.rooms[pick.room % plan.rooms.length]!;
            const made = lockFromRef(plan, { id: room.id }, null, {
              id: `lock-${locks.length + 1}`,
              created_at: AT,
              size_only: pick.size,
            });
            if (made.ok) locks.push(made.lock);
          }
          if (pick.walls)
            locks.push(
              wholeLock('outer_walls', null, { id: `lock-${locks.length + 1}`, created_at: AT }),
            );
          const r = regenerateHome(
            { requirements: emptyRequirements(), plan, locks, brief: c.brief, site: c.site },
            { keep: locks.map((l) => l.id), prefer, variation },
          );
          count(
            r.ok
              ? `options:${r.options.length}`
              : `${r.kind}${r.ok === false && 'lock_id' in r ? (r.lock_id ? ':lock' : ':limit') : ''}`,
          );
          if (r.ok) {
            expect(r.options.length).toBeGreaterThan(0);
            for (const o of r.options) {
              expect(checkLocksAcrossRegenerate(locks, plan, o.scene).breaches).toEqual([]);
              expect(hardOf(o.scene)).toEqual([]);
            }
            return;
          }
          expect(r.kind).not.toBe('refused');
          if (r.kind === 'blocked') {
            if (r.lock_id !== null) expect(locks.map((l) => l.id)).toContain(r.lock_id);
            expect(r.message.length).toBeGreaterThan(10);
          }
        },
      ),
      fcOptions(REGEN_PROPERTY_SEED, REGEN_PROPERTY_RUNS),
    );
    // eslint-disable-next-line no-console -- the outcome counts go into the record
    if (process.env.PLAN_FUZZ_REPORT) console.log(JSON.stringify(tally));
  }, 600_000);
});
