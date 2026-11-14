import type { PlanFinding } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { multiFloorFixtures } from './benchmark';
import { generatePlansMultiFloor, generatePlansV2 } from './generate-v2';
import {
  engineFindings,
  GEN_ADJACENCY,
  GEN_STAIR,
  HARD_ROOM_MINIMUM_RULE_IDS,
  HARD_RULE_IDS,
  HARD_SITE_RULE_IDS,
  isBaseHardFinding,
  isHardFinding,
  isHardSiteFinding,
} from './hard-checks';
import { DEFAULT_BRIEF } from './language';

/** BF-043: the hard class is one list in code (`09` section 4.2). */

const finding = (p: Partial<PlanFinding>): PlanFinding => ({
  rule_id: 'PL-X',
  severity: 'warning',
  basis: 'geometric',
  message: '',
  element_ids: [],
  source: null,
  ...p,
});

describe('HARD_RULE_IDS and isHardFinding', () => {
  it('lists the whole class', () => {
    expect([...HARD_RULE_IDS].sort()).toEqual(
      [
        'PL-GEO-04',
        'PL-SITE-01',
        'PL-SITE-02',
        'PL-SITE-03',
        'PL-SITE-04',
        'RM-01',
        'RM-02',
        'RM-04',
        GEN_STAIR,
        GEN_ADJACENCY,
      ].sort(),
    );
    expect(Object.isFrozen(HARD_RULE_IDS)).toBe(true);
  });

  it('every id in HARD_RULE_IDS is hard in the form the engine raises it', () => {
    for (const id of HARD_RULE_IDS) {
      const basis = HARD_ROOM_MINIMUM_RULE_IDS.includes(id)
        ? 'regulation'
        : HARD_SITE_RULE_IDS.includes(id)
          ? 'guideline'
          : 'geometric';
      expect(isHardFinding(finding({ rule_id: id, basis })), id).toBe(true);
    }
  });

  it('any error is hard (outside walls not closed, overlaps, PL-STAIR-06)', () => {
    for (const id of ['PL-GEO-01', 'PL-GEO-02', 'PL-GEO-03', 'PL-STAIR-06'])
      expect(isHardFinding(finding({ rule_id: id, severity: 'error' }))).toBe(true);
  });

  it('light, air, kitchen, Vastu and guidelines are soft', () => {
    for (const f of [
      finding({ rule_id: 'PL-VENT-01', basis: 'regulation' }),
      finding({ rule_id: 'PL-WIN-01', basis: 'regulation' }),
      finding({ rule_id: 'PL-KIT-01', basis: 'guideline' }),
      finding({ rule_id: 'PL-VASTU-01', severity: 'info', basis: 'preference' }),
      finding({ rule_id: 'VR-ROOM-05', severity: 'info', basis: 'preference' }),
      finding({ rule_id: 'PL-DOOR-01', basis: 'regulation' }),
    ])
      expect(isHardFinding(f), f.rule_id).toBe(false);
  });

  it('a room minimum is hard only with basis regulation; a skipped plot check (info) is soft', () => {
    expect(isHardFinding(finding({ rule_id: 'RM-01', basis: 'guideline' }))).toBe(false);
    expect(isHardFinding(finding({ rule_id: 'PL-SITE-02', severity: 'info' }))).toBe(false);
    expect(isHardSiteFinding(finding({ rule_id: 'PL-SITE-02' }))).toBe(true);
    expect(isHardSiteFinding(finding({ rule_id: 'RM-01', basis: 'regulation' }))).toBe(false);
  });

  it('the filter before BF-043 (the default without the hook) leaves room minimums out', () => {
    expect(isBaseHardFinding(finding({ rule_id: 'RM-01', basis: 'regulation' }))).toBe(false);
    expect(isBaseHardFinding(finding({ rule_id: 'PL-GEO-04' }))).toBe(true);
    expect(isBaseHardFinding(finding({ rule_id: 'PL-SITE-01' }))).toBe(true);
  });
});

describe('engineFindings: PL-GEN-STAIR', () => {
  it('walls on two levels and no stair', () => {
    const f = multiFloorFixtures().find((x) => x.id === 'mf03-g1-one-kitchen')!;
    const res = generatePlansMultiFloor({ brief: f.brief, site: f.site });
    if (!res.ok) throw new Error(res.reason);
    const home = res.variants[0]!.scene;
    expect(engineFindings(home)).toEqual([]);
    const noStair = engineFindings({ ...home, stairs: [] });
    expect(noStair.map((x) => x.rule_id)).toEqual([GEN_STAIR]);
    expect(isHardFinding(noStair[0]!)).toBe(true);
  });

  it('a one-floor plan never raises it', () => {
    const res = generatePlansV2({
      brief: { ...DEFAULT_BRIEF, home: 'independent_house' },
      site: null,
    });
    if (!res.ok) throw new Error(res.reason);
    expect(engineFindings(res.variants[0]!.scene)).toEqual([]);
  });
});
