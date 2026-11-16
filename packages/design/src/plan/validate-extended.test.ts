import type { PlanScene, RoomType } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { piece } from './__fixtures__/furniture-plans';
import { analysePlan } from './analyse';
import { applyPlanCommands } from './commands';
import { createBlankPlan } from './model';
import { generatePlans } from './generate';
import { DEFAULT_BRIEF } from './language';
import {
  ASSUMPTION_LABEL,
  EXTENDED_RULES,
  extendedFindings,
  turningCircleFits,
} from './rules-extended';
import { statusLadder, validatePlan } from './validate';

/** One rectangular room (centre lines), with a door of `doorW` on its top wall when given. */
function room(
  type: RoomType,
  name: string,
  w: number,
  h: number,
  doorW: number | null = 900,
): PlanScene {
  let p = applyPlanCommands(createBlankPlan('Ext'), [
    { type: 'add_rect_room', x_mm: 0, y_mm: 0, w_mm: w, h_mm: h, name, room_type: type },
  ]);
  if (doorW !== null) {
    const nodes = new Map(p.nodes.map((n) => [n.id, n]));
    const top = p.walls.find((x) => nodes.get(x.a)!.y_mm === 0 && nodes.get(x.b)!.y_mm === 0)!;
    p = applyPlanCommands(p, [
      {
        type: 'add_opening',
        opening: {
          wall_id: top.id,
          kind: 'door',
          offset_mm: w / 2,
          width_mm: doorW,
          height_mm: 2_100,
          sill_mm: 0,
          swing: 'none',
          side: 1,
        },
      },
    ]);
  }
  return p;
}

const ext = (p: PlanScene) => extendedFindings(p, p.levels[0]!.id, analysePlan(p));
const ids = (p: PlanScene) => ext(p).map((f) => f.rule_id);

describe('DS-053 rule register', () => {
  it('every rule has a source; an unread value is an assumption labelled REVIEW', () => {
    for (const r of EXTENDED_RULES) {
      expect(r.source.length, r.id).toBeGreaterThan(10);
      if (!r.verified) {
        expect(r.basis, r.id).toBe('assumption');
        expect(r.source, r.id).toContain(ASSUMPTION_LABEL);
      }
    }
  });
});

describe('PL-CIRC-01 passage width', () => {
  it('flags a passage narrower than the walking width', () => {
    expect(ids(room('other', 'Passage', 4_000, 1_000))).toContain('PL-CIRC-01');
  });
  it('passes a wide passage and ignores a narrow store room', () => {
    expect(ids(room('other', 'Passage', 4_000, 1_400))).not.toContain('PL-CIRC-01');
    expect(ids(room('other', 'Store', 4_000, 1_000))).not.toContain('PL-CIRC-01');
  });
});

describe('PL-ACC-01 step-free doors', () => {
  it('flags the living room reached through a narrow door (info by default)', () => {
    const f = ext(room('living', 'Living', 4_500, 4_000, 800)).find(
      (x) => x.rule_id === 'PL-ACC-01',
    )!;
    expect(f.severity).toBe('info');
    expect(f.basis).toBe('assumption');
  });
  it('is a warning when the brief asks for elders', () => {
    const p = room('living', 'Living', 4_500, 4_000, 800);
    const asked = { ...p, brief: { ...DEFAULT_BRIEF, priorities: ['elders' as const] } };
    expect(ext(asked).find((x) => x.rule_id === 'PL-ACC-01')!.severity).toBe('warning');
  });
  it('passes a 900 mm door', () => {
    expect(ids(room('living', 'Living', 4_500, 4_000, 900))).not.toContain('PL-ACC-01');
  });
});

describe('PL-ACC-02 turning circle', () => {
  it('fits in an empty living room and is blocked by a sofa in a small one', () => {
    const big = room('living', 'Living', 4_500, 4_000);
    expect(ids(big)).not.toContain('PL-ACC-02');
    const small = room('living', 'Living', 2_100, 2_000);
    const withSofa = { ...small, furniture: [piece('sofa_3seat', 'f1', 1_050, 1_000)] };
    expect(ids(withSofa)).toContain('PL-ACC-02');
  });
  it('a bathroom of 1,400 mm has no circle; the search is pure', () => {
    const bath = room('bathroom', 'Bath', 1_400, 2_000);
    expect(ids(bath)).toContain('PL-ACC-02');
    const g = analysePlan(bath).rooms[0]!;
    expect(turningCircleFits(g, [], 1_500)).toBe(false);
    expect(turningCircleFits(g, [], 1_000)).toBe(true);
  });
});

describe('extended checks in validatePlan', () => {
  it('only run when asked, per level, and never block the ladder with errors', () => {
    const p = room('other', 'Passage', 4_000, 1_000);
    expect(validatePlan(p).some((f) => f.rule_id === 'PL-CIRC-01')).toBe(false);
    const all = validatePlan(p, undefined, { extended: true });
    expect(all.some((f) => f.rule_id === 'PL-CIRC-01')).toBe(true);
    expect(
      all.filter((f) => f.rule_id.startsWith('PL-CIRC')).every((f) => f.severity !== 'error'),
    ).toBe(true);
  });

  it('a degenerate room gives PL-CHECK-ERR instead of breaking the check', () => {
    const p = room('living', 'Living', 4_500, 4_000);
    const an = analysePlan(p);
    const broken = {
      ...an,
      rooms: an.rooms.map((g) => ({ ...g, inner_polygon: [], polygon: null })),
    };
    const out = extendedFindings(p, p.levels[0]!.id, broken);
    expect(out.some((f) => f.rule_id === 'PL-CHECK-ERR')).toBe(true);
  });

  it('generated plans still have zero errors with the extended checks', () => {
    for (const bedrooms of [1, 2, 3] as const) {
      const res = generatePlans({ ...DEFAULT_BRIEF, bedrooms, bathrooms: bedrooms });
      if (!res.ok) continue;
      for (const v of res.variants) {
        const f = validatePlan(v.scene, undefined, { extended: true });
        expect(f.filter((x) => x.severity === 'error')).toEqual([]);
      }
    }
  });

  it('the ladder cannot reach a review step without its stored record (BF-141 section 15)', () => {
    const p = room('living', 'Living', 4_500, 4_000);
    const f = validatePlan(p);
    const ladder = statusLadder(p, f, 3);
    expect(ladder.find((s) => s.step === 'professionally_reviewed')!.reached).toBe(false);
    expect(ladder.find((s) => s.step === 'site_verified')!.reached).toBe(false);
    expect(ladder.find((s) => s.step === 'execution_approved')!.reached).toBe(false);
    // An approval entry alone (no review, no site visit) reaches nothing.
    const only = {
      ...p,
      reviews: [
        {
          step: 'execution_approved' as const,
          by_user_id: null,
          by_name: 'X',
          at: '2026-11-16T00:00:00.000Z',
          version: 3,
          note: null,
        },
      ],
    };
    expect(statusLadder(only, f, 3).find((s) => s.step === 'execution_approved')!.reached).toBe(
      false,
    );
    // A review of version 2 does not count on version 3.
    const old = {
      ...p,
      reviews: [{ ...only.reviews[0]!, step: 'professionally_reviewed' as const, version: 2 }],
    };
    expect(statusLadder(old, f, 3).find((s) => s.step === 'professionally_reviewed')!.reached).toBe(
      false,
    );
  });
});
