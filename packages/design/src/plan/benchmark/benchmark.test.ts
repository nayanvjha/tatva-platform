import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PLAN_FIXTURE_LABEL, planFixtures, runPlanBenchmark } from './index';

/**
 * DS-019 sub-task 16: the hard targets over every fixture (validity, reachability, `must`
 * adjacency, refusals and determinism, each 100 per cent for v2). One test per fixture keeps each
 * well under the 30 s limit on a loaded laptop. `should` adjacency, area error and runtime are
 * reported in `benchmark/reports/plan-v2.md`, not asserted (no wall-clock here).
 */

const fixtures = planFixtures();
/** DS-021: the committed DS-019 report; single-floor v2 output must stay byte-identical. */
const committed = JSON.parse(
  readFileSync(join(__dirname, '..', '..', '..', 'benchmark', 'reports', 'plan-v2.json'), 'utf8'),
) as { results: { fixture_id: string; v2: { output_hash: string } }[] };
const committedHash = new Map(committed.results.map((r) => [r.fixture_id, r.v2.output_hash]));

/**
 * BF-042 (D-BF-0421): v2 output hashes from the report committed before BF-042 (main c798a27) for
 * every fixture with no plot. The cap needs a plot, so these must not move.
 */
const NO_SITE_HASH_BEFORE_BF042: Readonly<Record<string, string>> = Object.freeze({
  'r01-1bhk-small': 'd10840b5',
  'r02-1bhk-open': '59cddb7',
  'r03-2bhk-default': '5a5089a5',
  'r04-2bhk-vastu-n': 'd742cda0',
  'r05-2bhk-elders': '6e77dc0e',
  'r06-2bhk-wide': '9e877d35',
  'r07-2bhk-narrow': 'f99acd9f',
  'r08-3bhk-default': 'aad995e9',
  'r09-3bhk-vastu-e': '34b5a9f9',
  'r10-3bhk-wfh': '1c7222e5',
  'r11-3bhk-large': '2919054',
  'r12-3bhk-open-vastu-w': '3bf63695',
  'r13-4bhk': 'bb36193e',
  'r14-4bhk-family': '60cf9d3c',
  'r15-4bhk-vastu-s': '397bef8a',
  'r16-4bhk-large': 'ba313fe0',
  'r17-1bhk-vastu-s': '14f90b56',
  'r18-2bhk-foyer-w': '566edca2',
  'r19-3bhk-children-n': 'f7377403',
  'r20-2bhk-house': '6fb3ad6a',
  'x01-too-narrow': '583e85ee',
  'x02-too-many-rooms': 'b576a71d',
});

/**
 * BF-042 (D-BF-0421): the fixtures whose v2 hash changed. The first seven had their frame capped
 * (they were the 21 of 52); x04 refuses as before, and its refusal now also carries a CannotFit.
 */
const BF042_CHANGED_HASHES: readonly string[] = [
  's05-rect-noroad',
  's06-rect-4bhk',
  'l02-lshape-3bhk-vastu',
  'l04-lshape-3bhk',
  't02-trap-3bhk',
  't04-trap-4bhk',
  'c04-corner-4bhk',
  'x04-site-too-small',
];

/**
 * BF-044 (D-BF-0445): the no-site fixtures with elders at home changed on purpose (the elders'
 * bedroom is named and must have a bathroom attached or beside it); every other hash holds.
 */
const BF044_ELDERS_HASHES: Readonly<Record<string, string>> = Object.freeze({
  'r05-2bhk-elders': 'dfc15455',
  'r14-4bhk-family': 'e6a0b8ce',
  'r16-4bhk-large': '7b01cf88',
});

/**
 * BF-045 (D-BF-0451): the ventilator is 600 by 500 mm (was 600 by 450), so every no-site fixture
 * with a layout changed its hash on purpose; the refusals hold. No score or metric reads the size.
 */
const BF045_VENTILATOR_HASHES: Readonly<Record<string, string>> = Object.freeze({
  'r01-1bhk-small': 'a99d521',
  'r02-1bhk-open': '5fe265eb',
  'r03-2bhk-default': 'a4890183',
  'r04-2bhk-vastu-n': '154dd522',
  'r05-2bhk-elders': '5d42e555',
  'r06-2bhk-wide': '49ec3ff',
  'r07-2bhk-narrow': 'a2cde415',
  'r08-3bhk-default': '93370d63',
  'r09-3bhk-vastu-e': '72b56f15',
  'r10-3bhk-wfh': '6984e5',
  'r11-3bhk-large': 'b1c96f44',
  'r12-3bhk-open-vastu-w': 'c876892b',
  'r13-4bhk': '2f176940',
  'r14-4bhk-family': 'cb4fe122',
  'r15-4bhk-vastu-s': 'b470d576',
  'r16-4bhk-large': 'f47c4222',
  'r17-1bhk-vastu-s': '99894b1e',
  'r18-2bhk-foyer-w': 'c8a18028',
  'r19-3bhk-children-n': '63ebbe35',
  'r20-2bhk-house': '57f9e604',
});

/**
 * BF-192 (D-BF-1920, D-BF-1924): Vastu followed is now a weighted goal with Vastu-led seeds, and
 * the seed leaves the Vastu switch out, so every no-site fixture with Vastu on changed on purpose.
 * Fixtures with Vastu off hold (byte-identical).
 */
const BF192_VASTU_HASHES: Readonly<Record<string, string>> = Object.freeze({
  'r04-2bhk-vastu-n': '7d7050a9',
  'r09-3bhk-vastu-e': '2ca74b24',
  'r12-3bhk-open-vastu-w': '420b595d',
  'r15-4bhk-vastu-s': '2b9d0d5b',
  'r17-1bhk-vastu-s': 'c4879991',
});

/**
 * BF-195 (D-BF-1951, D-BF-1957): the kitchen also matches in the north-west (SD-13 option A), so the
 * Vastu wording, labels and conflicts of two Vastu-on homes changed; their layouts, scores and areas
 * are the same as BF-192's (engine v1 leads only the three defaults).
 */
const BF195_VASTU_HASHES: Readonly<Record<string, string>> = Object.freeze({
  'r04-2bhk-vastu-n': '803a1359',
  'r12-3bhk-open-vastu-w': '62fb076f',
});

describe('no-site output is byte-identical after BF-042', () => {
  it.each(fixtures.filter((f) => !f.site).map((f) => [f.id]))('%s', (id) => {
    expect(NO_SITE_HASH_BEFORE_BF042[id]).toBeDefined();
    const r = runPlanBenchmark({ only: [id], repeat: false }).results[0]!;
    expect(r.v2.output_hash).toBe(
      BF195_VASTU_HASHES[id] ??
        BF192_VASTU_HASHES[id] ??
        BF045_VENTILATOR_HASHES[id] ??
        BF044_ELDERS_HASHES[id] ??
        NO_SITE_HASH_BEFORE_BF042[id],
    );
  });
  it('BF-045 changed every no-site fixture with a layout, and no refusal', () => {
    expect(Object.keys(BF045_VENTILATOR_HASHES).sort()).toEqual(
      fixtures
        .filter((f) => !f.site && !f.expect_refusal)
        .map((f) => f.id)
        .sort(),
    );
  });
  it('BF-192 changed only the no-site fixtures with Vastu on', () => {
    expect(Object.keys(BF192_VASTU_HASHES).sort()).toEqual(
      fixtures
        .filter((f) => !f.site && f.brief.vastu)
        .map((f) => f.id)
        .sort(),
    );
  });
  it('BF-044 changed only the fixtures with elders at home', () => {
    expect(Object.keys(BF044_ELDERS_HASHES).sort()).toEqual(
      fixtures
        .filter((f) => !f.site && f.brief.priorities.includes('elders'))
        .map((f) => f.id)
        .sort(),
    );
  });
  it('lists every no-site fixture and only those', () => {
    expect(Object.keys(NO_SITE_HASH_BEFORE_BF042).sort()).toEqual(
      fixtures
        .filter((f) => !f.site)
        .map((f) => f.id)
        .sort(),
    );
    expect(BF042_CHANGED_HASHES.every((id) => fixtures.find((f) => f.id === id)?.site)).toBe(true);
  });
});

describe('plan generator benchmark fixtures', () => {
  it('has at least 40 labelled briefs spanning the required cases', () => {
    expect(fixtures.length).toBeGreaterThanOrEqual(40);
    expect(PLAN_FIXTURE_LABEL).toMatch(/not a measure of homeowner satisfaction/);
    expect(new Set(fixtures.map((f) => f.id)).size).toBe(fixtures.length);
    for (const b of [1, 2, 3, 4]) expect(fixtures.some((f) => f.brief.bedrooms === b)).toBe(true);
    for (const s of ['none', 'rectangle', 'l_shape', 'trapezoid', 'corner'])
      expect(fixtures.some((f) => f.shape === s)).toBe(true);
    expect(
      fixtures.filter((f) => f.shape === 'corner').every((f) => f.site!.road_edges.length === 2),
    ).toBe(true);
    for (const facing of [null, 'north', 'east', 'south', 'west'])
      expect(fixtures.some((f) => f.brief.facing === facing)).toBe(true);
    expect(fixtures.some((f) => f.brief.vastu)).toBe(true);
    expect(fixtures.some((f) => !f.brief.vastu)).toBe(true);
    for (const e of ['pooja', 'study', 'utility', 'store', 'balcony', 'foyer'] as const)
      expect(fixtures.filter((f) => f.brief.extras.includes(e)).length).toBeGreaterThanOrEqual(2);
    for (const p of [
      'elders',
      'children',
      'work_from_home',
      'storage',
      'large_living',
      'large_bedrooms',
    ] as const)
      expect(fixtures.filter((f) => f.brief.priorities.includes(p)).length).toBeGreaterThanOrEqual(
        2,
      );
    expect(fixtures.filter((f) => f.expect_refusal).length).toBeGreaterThanOrEqual(3);
  });
});

describe('plan generator v2 hard targets (DS-019 sub-task 16)', () => {
  it.each(fixtures.map((f) => [f.id]))('%s', (id) => {
    const r = runPlanBenchmark({ only: [id] }).results[0]!;
    const v2 = r.v2;
    expect(v2.refusal_as_expected, `refusal: ${v2.refusal}`).toBe(true);
    expect(v2.deterministic).toBe(true);
    // DS-021: single-floor output is byte-identical to DS-019's committed report.
    expect(v2.output_hash).toBe(committedHash.get(id));
    if (r.expect_refusal) {
      expect(v2.variants).toBe(0);
      // v1 refuses the same briefs where it can run.
      if (r.v1.ran) expect(r.v1.refused).toBe(true);
      return;
    }
    expect(v2.variants).toBeGreaterThanOrEqual(1);
    expect(v2.valid).toBe(v2.variants);
    expect(v2.reachable).toBe(v2.variants);
    expect(v2.must_met).toBe(v2.must_of);
    expect(v2.scores.every((s) => s >= 0 && s <= 100)).toBe(true);
    if (v2.min_distance !== null) expect(v2.min_distance).toBeGreaterThanOrEqual(0.2);
  });
});
