import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type PlanReview, PlanScene, type PlanSource } from '@tatva/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { ROOM_MINIMUMS } from '../../rules';
import { generatePlans } from '../generate';
import { VASTU_PREFERENCES } from '../india';
import { DEFAULT_BRIEF } from '../language';
import { allProvenance, normalisePlanProvenance, provenance } from '../model';
import { statusLadder, validatePlan } from '../validate';
import { WET_AREA_RULES } from '../wet';
import { anyPlanWithOpeningsArb, fcOptions, parsed } from './arbitraries';

/**
 * DS-016 properties 5.1 to 5.6 of `validatePlan` and `statusLadder`, and the server's trust step
 * (sub-task 6: `normalisePlanProvenance` then `validatePlan`, as `plans.service.ts` does).
 */

/** Every rule id the checks can write, read from the source files and the rule tables. */
const KNOWN_RULE_IDS = (() => {
  const src = readFileSync(join(__dirname, '..', 'validate.ts'), 'utf8');
  const ids = new Set([...src.matchAll(/rule_id: '([A-Z0-9-]+)'/g)].map((m) => m[1]!));
  for (const r of Object.values(ROOM_MINIMUMS)) ids.add(r.id);
  for (const v of VASTU_PREFERENCES) ids.add(v.id);
  // DS-052: the water and air rules live in wet.ts, kitchen.ts and ventilation.ts.
  for (const r of WET_AREA_RULES) ids.add(r.id);
  return ids;
})();

const SOURCES: readonly PlanSource[] = [
  'user',
  'ai_estimate',
  'extracted',
  'calibrated',
  'sensor',
  'site_verified',
];

const generated = (() => {
  const out: PlanScene[] = [];
  for (const bedrooms of [1, 2, 3]) {
    const res = generatePlans({ ...DEFAULT_BRIEF, bedrooms, bathrooms: bedrooms });
    if (res.ok) out.push(...res.variants.map((v) => v.scene));
  }
  return out;
})();

const reviewArb: fc.Arbitrary<PlanReview> = fc.record({
  step: fc.constantFrom('professionally_reviewed', 'site_verified', 'execution_approved'),
  by_user_id: fc.constant(null),
  by_name: fc.constant('Reviewer'),
  at: fc.constant('2026-11-08T00:00:00.000Z'),
  version: fc.integer({ min: 1, max: 4 }),
  note: fc.constant(null),
});

/** A plan with random trust settings: wall sources, reviews, brief, facing, north, plot and
 * origin. */
const trustPlanArb = fc
  .record({
    base: fc.oneof(
      { arbitrary: anyPlanWithOpeningsArb.map((g) => g.plan), weight: 3 },
      { arbitrary: fc.constantFrom(...generated), weight: 1 },
    ),
    sources: fc.array(fc.constantFrom(...SOURCES), { minLength: 1, maxLength: 8 }),
    reviews: fc.array(reviewArb, { maxLength: 4 }),
    vastu: fc.option(fc.boolean()),
    facing: fc.constantFrom('north', 'east', 'south', 'west', null),
    north: fc.option(
      fc.record({
        bearing_deg: fc.integer({ min: 0, max: 359 }),
        source: fc.constantFrom('user', 'drawing', 'site_verified'),
        note: fc.constant(null),
      }),
    ),
    plot: fc.option(
      fc.tuple(fc.integer({ min: 3_000, max: 30_000 }), fc.integer({ min: 3_000, max: 30_000 })),
    ),
    origin: fc.constantFrom('generated', 'uploaded', 'blank'),
    edited: fc.boolean(),
  })
  .map((r) => {
    const plan: PlanScene = {
      ...r.base,
      walls: r.base.walls.map((w, i) => {
        const source = r.sources[i % r.sources.length]!;
        return { ...w, length: provenance(source, 1_000) };
      }),
      reviews: r.reviews,
      brief: r.vastu === null ? null : { ...DEFAULT_BRIEF, vastu: r.vastu },
      facing: r.facing,
      north: r.north,
      plot: r.plot
        ? {
            width: { value_mm: r.plot[0], provenance: provenance('user', r.plot[0]) },
            depth: { value_mm: r.plot[1], provenance: provenance('user', r.plot[1]) },
            outline: null,
            road_sides: [],
            rule_set_id: null,
          }
        : null,
      origin: { kind: r.origin, variant: null, seed: null, edited: r.edited },
    };
    return parsed(plan, 'trust').plan;
  });

const versionArb = fc.option(fc.integer({ min: 1, max: 4 }));

describe('validatePlan and statusLadder properties (DS-016)', () => {
  it('5.1 validatePlan never throws on a parsed plan', () => {
    fc.assert(
      fc.property(trustPlanArb, (plan) => {
        expect(() => validatePlan(plan)).not.toThrow();
      }),
      fcOptions(1651, 100),
    );
  });

  it('5.2 every finding has a known rule id', () => {
    expect(KNOWN_RULE_IDS.size).toBeGreaterThan(10);
    fc.assert(
      fc.property(trustPlanArb, (plan) => {
        for (const f of validatePlan(plan))
          if (!KNOWN_RULE_IDS.has(f.rule_id))
            throw new Error(
              `Finding rule id ${f.rule_id} is not a known rule.\nPlan: ${JSON.stringify(plan)}`,
            );
      }),
      fcOptions(1652, 100),
    );
  });

  it('5.3 every regulation finding names its source', () => {
    fc.assert(
      fc.property(trustPlanArb, (plan) => {
        for (const f of validatePlan(plan))
          if (f.basis === 'regulation' && !f.source)
            throw new Error(
              `Regulation finding ${f.rule_id} has no source.\nPlan: ${JSON.stringify(plan)}`,
            );
      }),
      fcOptions(1653, 100),
    );
  });

  it('5.4 Vastu findings appear only when the brief turns Vastu on and the facing is set', () => {
    fc.assert(
      fc.property(trustPlanArb, (plan) => {
        const vastu = validatePlan(plan).filter((f) => f.rule_id.startsWith('PL-VASTU'));
        if (vastu.length && !(plan.brief?.vastu && plan.facing))
          throw new Error(
            `Vastu findings without Vastu on and a facing.\nPlan: ${JSON.stringify(plan)}`,
          );
        for (const f of vastu) expect(f.basis).toBe('preference');
      }),
      fcOptions(1654, 100),
    );
  });

  it('5.5 from geometry_validated on, a step is reached only if the step before is', () => {
    fc.assert(
      fc.property(trustPlanArb, versionArb, (plan, version) => {
        const ladder = statusLadder(plan, validatePlan(plan), version);
        expect(ladder.map((s) => s.step)).toEqual([
          'ai_generated',
          'user_edited',
          'rule_checked',
          'geometry_validated',
          'professionally_reviewed',
          'site_verified',
          'execution_approved',
        ]);
        for (let i = 3; i < ladder.length; i++)
          if (ladder[i]!.reached && !ladder[i - 1]!.reached)
            throw new Error(`${ladder[i]!.step} is reached but ${ladder[i - 1]!.step} is not.`);
      }),
      fcOptions(1655, 100),
    );
  });

  it('5.6 execution_approved is never reached without a matching review on the given version', () => {
    fc.assert(
      fc.property(trustPlanArb, versionArb, (plan, version) => {
        const ladder = statusLadder(plan, validatePlan(plan), version);
        const approved = ladder.find((s) => s.step === 'execution_approved')!.reached;
        const review =
          version !== null &&
          plan.reviews.some((r) => r.step === 'execution_approved' && r.version === version);
        if (approved && !review)
          throw new Error(`Approved for execution without a review on version ${version}.`);
      }),
      fcOptions(1656, 100),
    );
  });

  it('server parity: after the trust step no site-verified length survives without a review', () => {
    fc.assert(
      fc.property(trustPlanArb, fc.integer({ min: 1, max: 4 }), (plan, version) => {
        const clean = normalisePlanProvenance(plan, version);
        // The API parses the result before storing it.
        expect(PlanScene.safeParse(clean).success).toBe(true);
        expect(() => validatePlan(clean)).not.toThrow();
        const verified = plan.reviews.some(
          (r) => r.step === 'site_verified' && r.version === version,
        );
        if (verified) return;
        const left = [
          ...allProvenance(clean).map((p) => p.source),
          ...clean.furniture.map((f) => f.size.source),
          ...(clean.north ? [clean.north.source] : []),
        ].filter((s) => s === 'site_verified');
        if (left.length)
          throw new Error(
            `${left.length} site-verified values survived without a review on version ${version}.`,
          );
        const ladder = statusLadder(clean, validatePlan(clean), version);
        expect(ladder.find((s) => s.step === 'site_verified')!.reached).toBe(false);
      }),
      fcOptions(1657, 60),
    );
  });
});
