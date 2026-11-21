import type { PlanFinding } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import {
  ftToMm,
  REGRESSION_GROUPS,
  REGRESSION_LABEL,
  regressionCases,
  runRegressionCase,
} from './regression';
import { hardFindingsOf, refusalCause } from './regression-expect';

/**
 * BF-041: the plan generator regression set (`15` section 2). One row per case: a case without a
 * known gap must hold its expectation; a case with a known gap must still fail exactly as
 * recorded, so a silent fix and a new failure both fail here. A case that throws fails with its
 * message. Fixture plot sizes are test inputs, not statistics.
 */

const cases = regressionCases();

const finding = (p: Partial<PlanFinding>): PlanFinding => ({
  rule_id: 'PL-X',
  severity: 'warning',
  basis: 'guideline',
  message: '',
  element_ids: [],
  source: null,
  ...p,
});

describe('hardFindingsOf (D-BF-0410)', () => {
  it('is the engine list since BF-043 (no stair is hard too)', () => {
    const noStair = finding({ rule_id: 'PL-GEN-STAIR', severity: 'error', basis: 'geometric' });
    expect(hardFindingsOf([noStair])).toEqual([noStair]);
  });
  it('keeps errors, plot limits and regulation room minimums; drops the rest', () => {
    const error = finding({ rule_id: 'PL-GEO-01', severity: 'error', basis: 'geometric' });
    const coverage = finding({ rule_id: 'PL-SITE-02', basis: 'guideline' });
    const roomReg = finding({ rule_id: 'RM-01', basis: 'regulation' });
    const vent = finding({ rule_id: 'PL-VENT-01', basis: 'regulation' });
    const roomGuide = finding({ rule_id: 'RM-01', basis: 'guideline' });
    expect(hardFindingsOf([error, coverage, roomReg, vent, roomGuide])).toEqual([
      error,
      coverage,
      roomReg,
    ]);
  });
  it('treats an unreachable room as hard and a skipped plot check (info) as soft', () => {
    const unreachable = finding({ rule_id: 'PL-GEO-04', basis: 'geometric' });
    const skipped = finding({ rule_id: 'PL-SITE-03', severity: 'info' });
    expect(hardFindingsOf([unreachable, skipped])).toEqual([unreachable]);
  });
});

describe('refusalCause (interim, until the engine returns CannotFit)', () => {
  it('reads the five causes from the engines’ words', () => {
    expect(
      refusalCause('Homes on two or three floors need a rectangular buildable area for now.'),
    ).toBe('shape_unsupported');
    expect(refusalCause('The stair needs about 9.4 m² on each floor; ...')).toBe('stair_no_space');
    expect(
      refusalCause(
        '... this plot allows about 36.3 m² on one floor (the 65 per cent coverage limit).',
      ),
    ).toBe('rule_cap');
    expect(refusalCause('The buildable area is too small or too narrow for outer walls.')).toBe(
      'too_narrow',
    );
    expect(refusalCause('... on one floor (the buildable area after setbacks).')).toBe('too_small');
    expect(
      refusalCause('The rooms do not fit this plot with every room reachable and the rules met.'),
    ).toBeNull();
  });
});

describe('plan regression set: shape', () => {
  it('converts feet on the 50 mm grid', () => {
    expect(ftToMm(20)).toBe(6_100);
    expect(ftToMm(30)).toBe(9_150);
    expect(ftToMm(15)).toBe(4_550);
  });

  it('is bounded, labelled and has unique ids', () => {
    expect(cases.length).toBeGreaterThanOrEqual(120);
    expect(cases.length).toBeLessThanOrEqual(180);
    expect(REGRESSION_LABEL).toMatch(/not market statistics/);
    expect(new Set(cases.map((c) => c.id)).size).toBe(cases.length);
  });

  it('covers every group in 15 section 2', () => {
    for (const g of REGRESSION_GROUPS) expect(cases.some((c) => c.group === g)).toBe(true);
    // Orientation: every rectangle size with the road on each of the four sides, facing to match.
    for (const g of ['small', 'medium', 'large', 'narrow', 'wide'] as const) {
      const sizes = new Set(cases.filter((c) => c.group === g).map((c) => c.inputs.plot));
      for (const s of sizes)
        for (const side of ['north', 'east', 'south', 'west'] as const)
          expect(
            cases.some(
              (c) =>
                c.group === g &&
                c.inputs.plot === s &&
                c.inputs.road === side &&
                c.brief.facing === side &&
                c.site.entrance_edge !== null,
            ),
          ).toBe(true);
    }
    // Irregular: L shape and trapezoid with the road on each side, a cut corner, multi-floor.
    for (const shape of ['l_shape', 'trapezoid'] as const)
      for (const side of ['north', 'east', 'south', 'west'] as const)
        expect(
          cases.some(
            (c) => c.inputs.shape === shape && c.inputs.road === side && c.engine_path === 'v2',
          ),
        ).toBe(true);
    expect(cases.some((c) => c.inputs.shape === 'cut_corner')).toBe(true);
    // EC-014 (D-EC-1402): multi-floor on irregular plots runs on the largest inner rectangle: a
    // trapezoid that returns options and an L whose rectangle is too small, said as too_small.
    expect(
      cases.some(
        (c) =>
          c.inputs.shape === 'l_shape' &&
          c.engine_path === 'multifloor' &&
          c.expect.kind === 'cannot_fit' &&
          c.expect.cause === 'too_small',
      ),
    ).toBe(true);
    expect(
      cases.some(
        (c) =>
          c.inputs.shape === 'trapezoid' &&
          c.engine_path === 'multifloor' &&
          c.expect.kind === 'options',
      ),
    ).toBe(true);
    // Floors: one, two and three.
    for (const n of [1, 2, 3])
      expect(cases.some((c) => c.group === 'floors' && c.inputs.floors === n)).toBe(true);
    // Room sets: 1 to 4 BHK, pooja, parking, study, elders.
    for (const n of [1, 2, 3, 4])
      expect(cases.some((c) => c.group === 'room_sets' && c.brief.bedrooms === n)).toBe(true);
    for (const t of ['pooja', 'parking', 'study', 'elders'])
      expect(cases.some((c) => c.group === 'room_sets' && c.tags.includes(t))).toBe(true);
    // Typology: a row house and a villa.
    for (const h of ['row_house', 'villa'] as const)
      expect(cases.some((c) => c.brief.home === h)).toBe(true);
    // Vastu: each orientation with each mode.
    for (const side of ['north', 'east', 'south', 'west'] as const)
      for (const mode of ['follow', 'practical', 'off'] as const)
        expect(
          cases.some(
            (c) =>
              c.group === 'vastu' &&
              c.inputs.road === side &&
              c.inputs.vastu_mode === mode &&
              c.brief.vastu === (mode !== 'off'),
          ),
        ).toBe(true);
    // Impossible: 4BHK on 20 x 30 ft and parking on a 15 ft frontage.
    expect(cases.some((c) => c.id === 'impossible-4bhk-20x30')).toBe(true);
    expect(cases.some((c) => c.id === 'impossible-parking-15ft')).toBe(true);
  });

  it('names a fixing prompt and a recorded failure for every known gap', () => {
    for (const c of cases.filter((x) => x.known_gap)) {
      expect(['BF-192']).toContain(c.known_gap!.fixed_by);
      expect(c.known_gap!.note.length).toBeGreaterThan(10);
    }
    // BF-042, BF-043 and BF-044 cleared their gaps: no case waits on them any more.
    for (const done of ['BF-042', 'BF-043', 'BF-044'])
      expect(cases.filter((x) => (x.known_gap?.fixed_by as string) === done)).toEqual([]);
    for (const c of cases.filter((x) => x.tags.includes('parking')))
      expect(c.known_gap).toBeUndefined();
  });

  it('BF-044: parking, elders and attached-bath cases are in the set', () => {
    for (const cars of [1, 2])
      for (const id of [
        '30x40-north',
        '30x50-north',
        '30x50-east',
        '30x50-south',
        '30x50-west',
        '40x60-north',
      ])
        expect(
          cases.some((c) => c.id === `parking-${cars}car-${id}` && c.brief.parking_cars === cars),
        ).toBe(true);
    expect(cases.some((c) => c.tags.includes('elders') && c.inputs.floors === 1)).toBe(true);
    expect(cases.some((c) => c.tags.includes('elders') && c.inputs.floors === 2)).toBe(true);
    for (const n of [0, 1, 2, 3])
      expect(cases.find((c) => c.id === `attached-3bhk-${n}`)?.brief.attached_baths).toBe(n);
    const narrow = cases.find((c) => c.id === 'impossible-parking-15ft')!;
    expect(narrow.expect).toEqual({ kind: 'cannot_fit', cause: 'too_narrow' });
    expect(narrow.brief.parking_cars).toBe(1);
  });
});

describe('plan regression set: no plot limit finding after BF-042', () => {
  it('no option of any case carries PL-SITE-01 to PL-SITE-04', () => {
    for (const c of cases.filter((x) => x.known_gap?.fails_as.kind === 'hard_findings'))
      expect(
        (c.known_gap!.fails_as as { rules: string[] }).rules.filter((r) => r.startsWith('PL-SITE')),
        c.id,
      ).toEqual([]);
  });
});

describe('plan regression set: every case', () => {
  it.each(cases.map((c) => [c.id, c] as const))('%s', (_id, c) => {
    const r = runRegressionCase(c);
    expect(r.outcome, r.message ?? '').not.toBe('threw');
    if (!c.known_gap) {
      expect(r.held, r.message ?? '').toBe(true);
      if (c.expect.kind === 'options') expect(r.hard_per_option.every((n) => n === 0)).toBe(true);
      return;
    }
    // A known gap: it must still fail exactly as recorded (a fix or a new failure both show).
    const how = JSON.stringify({
      outcome: r.outcome,
      cause: r.cause,
      hard_rules: r.hard_rules,
      recorded: c.known_gap.fails_as,
    });
    expect(r.as_recorded, `${c.id} no longer fails as recorded: ${how}`).toBe(true);
    if (c.expect.kind !== 'not_supported') expect(r.held, how).toBe(false);
  });
});
