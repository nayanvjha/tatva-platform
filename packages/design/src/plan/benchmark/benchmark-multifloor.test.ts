import { describe, expect, it } from 'vitest';
import { multiFloorFixtures, runMultiFloorBenchmark } from './index';

/**
 * DS-021 sub-task 16: the multi-floor hard targets, split from `benchmark.test.ts` (D-DS-153) so the
 * two benchmark files run in separate workers instead of one 87 s file.
 */

const mf = multiFloorFixtures();

describe('multi-floor benchmark fixtures (DS-021 sub-task 15)', () => {
  it('has at least 15 labelled multi-floor briefs spanning the required cases', () => {
    expect(mf.length).toBeGreaterThanOrEqual(15);
    expect(new Set(mf.map((f) => f.id)).size).toBe(mf.length);
    for (const k of [
      'g_plus_two_kitchens',
      'g_plus_one_kitchen',
      'duplex',
      'g_plus_2',
      'external',
      'elders',
      'refuse',
    ] as const)
      expect(mf.some((f) => f.kind === k)).toBe(true);
    expect(mf.filter((f) => f.expect_refusal).length).toBeGreaterThanOrEqual(2);
    expect(mf.every((f) => (f.brief.floors?.length ?? 0) >= 2)).toBe(true);
  });
});

describe('multi-floor hard targets (DS-021 sub-task 16)', () => {
  it.each(mf.map((f) => [f.id]))('%s', (id) => {
    const r = runMultiFloorBenchmark({ only: [id] }).results[0]!;
    expect(r.refusal_as_expected, `refusal: ${r.refusal}`).toBe(true);
    expect(r.deterministic).toBe(true);
    if (r.expect_refusal) {
      expect(r.variants).toBe(0);
      return;
    }
    expect(r.variants).toBeGreaterThanOrEqual(1);
    expect(r.valid).toBe(r.variants);
    expect(r.reachable).toBe(r.variants);
    expect(r.stair_valid).toBe(r.variants);
    expect(r.void_linked).toBe(r.variants);
    expect(r.exterior_stacked).toBe(r.variants);
    if (r.distinct_cores !== null) expect(r.distinct_cores).toBe(true);
    expect(r.scores.every((s) => s >= 0 && s <= 100)).toBe(true);
  });
});

/** BF-042 (D-BF-0421): multi-floor hashes before BF-042 (main c798a27) for fixtures with no plot.
 * Only mf15 (the national-rule plot) changed: its frame is now capped. */
const MF_NO_SITE_HASH_BEFORE_BF042: Readonly<Record<string, string>> = Object.freeze({
  'mf01-g1-two-kitchens': 'cd7cd4a7',
  'mf02-g1-two-kitchens-large': '54e58e0e',
  'mf03-g1-one-kitchen': '5098aa03',
  'mf04-g1-one-kitchen-study': '36420851',
  'mf05-duplex': '1c64b119',
  'mf06-duplex-open-kitchen': 'd4d60889',
  'mf07-duplex-elders': 'e55b574b',
  'mf08-g1-elders': 'cac67586',
  'mf09-g2': '57ca73eb',
  'mf10-g2-three-kitchens': 'a9960a35',
  'mf11-external-two-kitchens': '9e28bfe2',
  'mf12-external-rooms-above': '51a59fa2',
  'mf13-either-stair': '9c2d6f7d',
  'mf17-refuse-tight': 'de703c6a',
  'mf18-refuse-tight-g2': 'de703c6a',
  'mf20-worst-g2': '34fa7e61',
});

/** BF-044 (D-BF-0445): the elders fixtures changed on purpose (the elders' bedroom is named,
 * a second bathroom moves down with it when the floor above keeps one, and it must have a
 * bathroom attached or beside it); every other hash holds. */
const MF_BF044_ELDERS_HASHES: Readonly<Record<string, string>> = Object.freeze({
  'mf07-duplex-elders': '3fc20ba2',
  'mf08-g1-elders': 'e42185f8',
  'mf20-worst-g2': '9e5f4f20',
});

/** BF-045 (D-BF-0451): the 600 by 500 mm ventilator changed every no-site fixture with a layout on
 * purpose; the refusals hold. */
const MF_BF045_VENTILATOR_HASHES: Readonly<Record<string, string>> = Object.freeze({
  'mf01-g1-two-kitchens': '620ad9b3',
  'mf02-g1-two-kitchens-large': '1d130836',
  'mf03-g1-one-kitchen': '53ef2eb1',
  'mf04-g1-one-kitchen-study': 'ebfc6141',
  'mf05-duplex': '312f27a9',
  'mf06-duplex-open-kitchen': 'e0cb70a1',
  'mf07-duplex-elders': 'fd46926c',
  'mf08-g1-elders': '44879f36',
  'mf09-g2': '690f045',
  'mf10-g2-three-kitchens': 'efe5dcb7',
  'mf11-external-two-kitchens': '8fe1fd6a',
  'mf12-external-rooms-above': 'e9d0cc72',
  'mf13-either-stair': '3346e939',
  'mf20-worst-g2': 'c686ed9c',
});

/** BF-192 (D-BF-1920, D-BF-1924): the no-site homes with Vastu on changed on purpose (Vastu is a
 * goal on the ground floor and the seed leaves the Vastu switch out); Vastu off holds. */
const MF_BF192_VASTU_HASHES: Readonly<Record<string, string>> = Object.freeze({
  'mf13-either-stair': '742195e8',
  'mf20-worst-g2': 'c7bcec4c',
});

// int-7: windows are capped at the contract's 6000 mm (`PlanOpening.width_mm`); mf09-g2 had an
// upper-floor window wider than that, so its scene failed the contract. Only it changed.
const MF_INT7_OPENING_CAP_HASHES: Readonly<Record<string, string>> = Object.freeze({
  'mf09-g2': '568694d7',
});

describe('multi-floor no-site output is byte-identical after BF-042', () => {
  it.each(mf.filter((f) => !f.site).map((f) => [f.id]))('%s', (id) => {
    const r = runMultiFloorBenchmark({ only: [id], repeat: false }).results[0]!;
    expect(r.output_hash).toBe(
      MF_INT7_OPENING_CAP_HASHES[id] ??
        MF_BF192_VASTU_HASHES[id] ??
        MF_BF045_VENTILATOR_HASHES[id] ??
        MF_BF044_ELDERS_HASHES[id] ??
        MF_NO_SITE_HASH_BEFORE_BF042[id],
    );
  });
  it('BF-045 changed every no-site fixture with a layout, and no refusal', () => {
    expect(Object.keys(MF_BF045_VENTILATOR_HASHES).sort()).toEqual(
      mf
        .filter((f) => !f.site && !f.expect_refusal)
        .map((f) => f.id)
        .sort(),
    );
  });
  it('BF-192 changed only the no-site homes with Vastu on', () => {
    expect(Object.keys(MF_BF192_VASTU_HASHES).sort()).toEqual(
      mf
        .filter((f) => !f.site && !f.expect_refusal && f.brief.vastu)
        .map((f) => f.id)
        .sort(),
    );
  });
  it('BF-044 changed only the fixtures with elders at home', () => {
    expect(Object.keys(MF_BF044_ELDERS_HASHES).sort()).toEqual(
      mf
        .filter((f) => !f.site && f.brief.priorities.includes('elders'))
        .map((f) => f.id)
        .sort(),
    );
  });
});
