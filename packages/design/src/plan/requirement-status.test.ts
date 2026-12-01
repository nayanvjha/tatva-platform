import {
  wishKey,
  type HomeRequirements,
  type PlanBrief,
  type PlanScene,
  type PlanSite,
} from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { applyPlanCommand } from './commands';
import { DEFAULT_BRIEF } from './language';
import { createBlankPlan } from './model';
import { emptyRequirements, requirementsFromBrief } from './requirements';
import { evaluateRequirements } from './requirement-status';
import { nationalRuleSet, rectSite } from './site';

/** Scenario 2 W1.10: requirement rows decided by the plan's own checks. */
const ft = (v: number) => Math.round((v * 304.8) / 50) * 50;
const smallSite: PlanSite = {
  ...rectSite(ft(20), ft(40), 'user'),
  road_edges: [
    {
      edge_index: 0,
      road_width_mm: {
        value_mm: 9_000,
        provenance: { source: 'user', confidence: null, uncertainty_mm: 0, note: null },
      },
    },
  ],
  entrance_edge: 0,
  rule_set: nationalRuleSet({ front: 1_500, rear: 1_000, side: 0 }),
};

function homeWith(bedrooms: number, site: PlanSite | null = null): PlanScene {
  let p = createBlankPlan('Home');
  for (let i = 0; i < bedrooms; i++)
    p = applyPlanCommand(p, {
      type: 'add_rect_room',
      x_mm: i * 3_000,
      y_mm: 0,
      w_mm: 3_000,
      h_mm: 3_000,
      name: `Bedroom ${i + 1}`,
      room_type: 'bedroom',
    });
  return site ? { ...p, site } : p;
}
const req = (over: Partial<HomeRequirements>): HomeRequirements => ({
  ...emptyRequirements(),
  ...over,
});
const row = (rows: ReturnType<typeof evaluateRequirements>, key: string) =>
  rows.find((r) => r.key === key)!;
const confirmation = (key: string, version: number) => ({
  key,
  version,
  by_user_id: '00000000-0000-4000-8000-000000000001',
  by_name: 'Asha',
  at: '2026-11-30T06:00:00.000Z',
});

describe('evaluateRequirements (W1.10)', () => {
  it('AC-01: three bedrooms in the plan meet "3 bedrooms" with check evidence', () => {
    const r = row(
      evaluateRequirements(req({ bedrooms: 3 }), { scene: homeWith(3), version: 14 }, []),
      'bedrooms',
    );
    expect(r).toMatchObject({
      status: 'met',
      evidence: { kind: 'check', check: 'bedrooms', version: 14, observed: 3 },
      confirmable: false,
    });
  });

  it('AC-02: two bedrooms leave it Open with the difference in words', () => {
    const r = row(
      evaluateRequirements(req({ bedrooms: 3 }), { scene: homeWith(2), version: 14 }, []),
      'bedrooms',
    );
    expect(r).toMatchObject({
      status: 'open',
      reason: 'The plan has 2 bedrooms; you asked for 3',
      evidence: null,
    });
  });

  it('AC-03: a plot that cannot fit what was asked makes bedrooms and parking a Conflict with ways to fit', () => {
    const brief: PlanBrief = {
      ...DEFAULT_BRIEF,
      home: 'independent_house',
      bedrooms: 4,
      bathrooms: 4,
      extras: ['pooja', 'study'],
      plot_width_mm: ft(20),
      plot_depth_mm: ft(40),
    };
    const asked = { ...requirementsFromBrief(brief), parking_cars: 1 as const };
    const rows = evaluateRequirements(asked, { scene: homeWith(2, smallSite), version: 3 }, []);
    for (const key of ['bedrooms', 'parking_cars']) {
      expect(row(rows, key).status).toBe('conflict');
      expect(row(rows, key).options.length).toBeGreaterThan(0);
    }
  });

  it('AC-04 and AC-05: a wish is Open until confirmed on the current version, then Open again after a save', () => {
    const wish = 'sunny reading corner';
    const r0 = row(
      evaluateRequirements(req({ wishes: [wish] }), { scene: homeWith(1), version: 14 }, []),
      wishKey(wish),
    );
    expect(r0).toMatchObject({
      status: 'open',
      reason: 'Tatva cannot check this from the plan',
      confirmable: true,
    });
    const c = [confirmation(wishKey(wish), 14)];
    const r1 = row(
      evaluateRequirements(req({ wishes: [wish] }), { scene: homeWith(1), version: 14 }, c),
      wishKey(wish),
    );
    expect(r1).toMatchObject({
      status: 'met',
      evidence: { kind: 'person_confirmed', version: 14, by: 'Asha' },
    });
    const r2 = row(
      evaluateRequirements(req({ wishes: [wish] }), { scene: homeWith(1), version: 15 }, c),
      wishKey(wish),
    );
    expect(r2).toMatchObject({
      status: 'open',
      reason: 'Confirmed on version 14; please check again',
    });
  });

  it('AC-08: with no saved plan, checkable rows are Open and none is Met', () => {
    const rows = evaluateRequirements(
      req({ bedrooms: 2, kitchen: 'open', parking_cars: 1, extras: ['pooja'] }),
      null,
      [],
    );
    expect(
      rows.every((r) => r.status === 'open' && r.reason === 'There is no saved plan to check yet'),
    ).toBe(true);
  });

  it('AC-09: a requirement not given has no row; a stale confirmation for it is ignored', () => {
    const rows = evaluateRequirements(req({ wishes: [] }), { scene: homeWith(1), version: 2 }, [
      confirmation(wishKey('gone'), 2),
    ]);
    expect(rows).toEqual([]);
  });

  it('marks values Tatva assumed', () => {
    const r = row(
      evaluateRequirements(
        req({ bedrooms: 1, sources: { bedrooms: { kind: 'assumed', quote: null } } }),
        { scene: homeWith(1), version: 1 },
        [],
      ),
      'bedrooms',
    );
    expect(r.assumed).toBe(true);
  });
});
