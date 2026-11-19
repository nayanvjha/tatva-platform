import type { PlanScene } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { applyPlanCommands } from './commands';
import { createBlankPlan, normalisePlanProvenance } from './model';
import { refusalFor, PLAN_APPROVAL_REFUSAL } from './conversation/refusals';
import {
  applySiteVerification,
  compareSiteMeasurements,
  drawnWallLengths,
  geometryFingerprint,
} from './site-visit';
import { statusLadder, validatePlan } from './validate';

function box(): PlanScene {
  return applyPlanCommands(createBlankPlan('Site'), [
    {
      type: 'add_rect_room',
      x_mm: 0,
      y_mm: 0,
      w_mm: 4_000,
      h_mm: 3_000,
      name: 'Bedroom',
      room_type: 'bedroom',
    },
  ]);
}

describe('DS-055 site visit matching', () => {
  const p = box();
  const drawn = drawnWallLengths(p);
  const [w1, w2, w3] = p.walls.map((w) => w.id);

  it('compares within and outside tolerance, largest difference first', () => {
    const d = compareSiteMeasurements(
      p,
      [
        { element_id: w1!, measured_mm: drawn.get(w1!)! + 10, photos: 1 },
        { element_id: w2!, measured_mm: drawn.get(w2!)! - 80, photos: 2 },
        { element_id: 'nope', measured_mm: 1_000, photos: 0 },
      ],
      20,
    );
    expect(d.map((x) => x.wall_id)).toEqual([w2, w1]);
    expect(d[0]!).toMatchObject({ difference_mm: -80, within_tolerance: false, photos: 2 });
    expect(d[1]!).toMatchObject({ difference_mm: 10, within_tolerance: true });
  });

  it('verifies only walls within tolerance and never moves geometry', () => {
    const out = applySiteVerification(
      p,
      [
        { element_id: w1!, measured_mm: drawn.get(w1!)! + 15, photos: 1 },
        { element_id: w2!, measured_mm: drawn.get(w2!)! + 300, photos: 1 },
      ],
      20,
      { visitor_name: 'A. Architect', date: '2026-11-16' },
    );
    expect(out.verified).toEqual([w1]);
    expect(out.outside).toEqual([w2]);
    const byId = new Map(out.plan.walls.map((w) => [w.id, w]));
    expect(byId.get(w1!)!.length.source).toBe('site_verified');
    expect(byId.get(w1!)!.length.uncertainty_mm).toBeGreaterThanOrEqual(15);
    expect(byId.get(w1!)!.length.note).toBe('Site visit by A. Architect, 2026-11-16');
    expect(byId.get(w2!)!.length.source).toBe(p.walls[1]!.length.source);
    expect(byId.get(w3!)!.length).toEqual(p.walls[2]!.length);
    expect(out.plan.nodes).toEqual(p.nodes);
  });

  it('geometryFingerprint ignores provenance and notes but changes when a node moves', () => {
    const verified = applySiteVerification(
      p,
      p.walls.map((w) => ({ element_id: w.id, measured_mm: drawn.get(w.id)!, photos: 1 })),
      20,
      { visitor_name: 'A', date: '2026-11-16' },
    ).plan;
    expect(geometryFingerprint(verified)).toBe(geometryFingerprint(p));
    const moved = {
      ...p,
      nodes: p.nodes.map((n, i) => (i === 0 ? { ...n, x_mm: n.x_mm + 10 } : n)),
    };
    expect(geometryFingerprint(moved)).not.toBe(geometryFingerprint(p));
  });

  it('per-length trust: only the listed walls keep site_verified (DS-055 item 6)', () => {
    const claimed = {
      ...p,
      walls: p.walls.map((w) => ({
        ...w,
        length: { ...w.length, source: 'site_verified' as const },
      })),
    };
    const fixed = normalisePlanProvenance(claimed, 2, new Set([w1!]));
    expect(fixed.walls.map((w) => w.length.source)).toEqual([
      'site_verified',
      'sensor',
      'sensor',
      'sensor',
    ]);
    // A set always wins over a plan-wide review entry.
    const reviewed = {
      ...claimed,
      reviews: [
        {
          step: 'site_verified' as const,
          by_user_id: null,
          by_name: 'X',
          at: '2026-11-16T00:00:00.000Z',
          version: 2,
          note: null,
        },
      ],
    };
    expect(
      normalisePlanProvenance(reviewed, 2, new Set()).walls.every(
        (w) => w.length.source === 'sensor',
      ),
    ).toBe(true);
  });

  it('the ladder reaches site verified only when every wall is verified', () => {
    const entry = (step: 'professionally_reviewed' | 'site_verified') => ({
      step,
      by_user_id: null,
      by_name: 'A',
      at: '2026-11-16T00:00:00.000Z',
      version: 2,
      note: null,
    });
    const some = applySiteVerification(
      p,
      [{ element_id: w1!, measured_mm: drawn.get(w1!)!, photos: 1 }],
      20,
      { visitor_name: 'A', date: '2026-11-16' },
    ).plan;
    const withReviews = (x: PlanScene) => ({
      ...x,
      reviews: [entry('professionally_reviewed'), entry('site_verified')],
    });
    const step = (x: PlanScene) =>
      statusLadder(x, validatePlan(x), 2).find((s) => s.step === 'site_verified')!.reached;
    expect(step(withReviews(some))).toBe(false);
    const all = applySiteVerification(
      p,
      p.walls.map((w) => ({ element_id: w.id, measured_mm: drawn.get(w.id)!, photos: 1 })),
      20,
      { visitor_name: 'A', date: '2026-11-16' },
    ).plan;
    expect(step(withReviews(all))).toBe(true);
  });
});

describe('BF-141 item 9: the reader refuses approval', () => {
  it.each(['approve my plan', 'is this approved', 'Is my plan approved?', 'can you approve it'])(
    '%s',
    (t) => {
      expect(refusalFor(t)).toEqual({ reason: 'legal_approval', message: PLAN_APPROVAL_REFUSAL });
    },
  );
  it('keeps the building approval refusal for the municipality', () => {
    expect(refusalFor('will the municipality pass this')!.message).not.toBe(PLAN_APPROVAL_REFUSAL);
    expect(PLAN_APPROVAL_REFUSAL).toBe(
      'Only you and your reviewing professional can approve a plan. Tatva cannot approve it.',
    );
  });
});
