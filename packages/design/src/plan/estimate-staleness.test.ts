import { describe, expect, it } from 'vitest';
import type { BoqLine, EstimateLine } from '@tatva/contracts';
import { planBoq } from './boq';
import { estimateStaleness } from './estimate-staleness';
import { blank, rect } from './fixtures/wet-plans';

/** Scenario 2 W3.07: staleness of plan-filled estimate lines (pure). */
const plan = rect(blank(), 0, 0, 4_000, 3_000, 'Living', 'living');
const boq = planBoq(plan, { generated_at: '2026-12-03T00:00:00.000Z', units: 'metric' });
const floor = boq.rooms[0]!.lines.find((l) => l.id.endsWith(':flooring'))!;
const line = (over: Partial<EstimateLine> = {}): EstimateLine => ({
  line_no: 1,
  line_key: '00000000-0000-4000-8000-000000000001',
  room: 'Living',
  kind: 'item',
  label: floor.item,
  quantity: floor.quantity,
  unit: floor.unit,
  rate_paise: 50_000,
  amount_paise: 0,
  spec: { finish: 'Fixture tile 101' },
  source: {
    kind: 'plan',
    plan_id: '00000000-0000-4000-8000-000000000009',
    plan_version: 1,
    boq_line_id: floor.id,
    caution: false,
    rate_card_id: null,
    band: null,
  },
  ...over,
});
const now = (specOf: (l: BoqLine) => string | null, version = 2) => ({
  plan_id: '00000000-0000-4000-8000-000000000009',
  version,
  boq,
  specOf,
});

describe('estimateStaleness (W3.07)', () => {
  it('AC-02: same quantities and codes at a newer version stay current', () => {
    const r = estimateStaleness(
      [line()],
      now((l) => (l.id === floor.id ? 'Fixture tile 101' : null)),
    );
    expect(r.stale).toBe(false);
    expect(r.to_plan_version).toBe(2);
  });
  it('AC-01: a changed quantity is listed with the old and new numbers', () => {
    const r = estimateStaleness(
      [line({ quantity: 20 })],
      now((l) => (l.id === floor.id ? 'Fixture tile 101' : null)),
    );
    expect(r.stale).toBe(true);
    expect(r.changed[0]).toMatchObject({ old_quantity: 20, new_quantity: floor.quantity });
  });
  it('AC-07: a changed specification code is listed with old and new code', () => {
    const r = estimateStaleness(
      [line()],
      now((l) => (l.id === floor.id ? 'Fixture tile 202' : null)),
    );
    expect(r.stale).toBe(true);
    expect(r.spec_changed[0]).toMatchObject({
      old_code: 'Fixture tile 101',
      new_code: 'Fixture tile 202',
    });
  });
  it('a BOQ line gone is removed; manual lines are ignored; same version is never stale', () => {
    const gone = line({
      source: { ...line().source!, boq_line_id: 'r9:flooring' } as EstimateLine['source'],
    });
    expect(
      estimateStaleness(
        [gone],
        now(() => null),
      ).removed,
    ).toHaveLength(1);
    expect(
      estimateStaleness(
        [line({ source: null })],
        now(() => null),
      ).stale,
    ).toBe(false);
    expect(
      estimateStaleness(
        [line({ quantity: 20 })],
        now(() => null, 1),
      ).stale,
    ).toBe(false);
  });
});
