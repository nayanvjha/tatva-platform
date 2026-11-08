import { describe, expect, it } from 'vitest';
import {
  BOQ_CATEGORY_LABEL,
  BOQ_DISCLAIMER,
  BOQ_SCHEMA,
  BoqCategory,
  BoqLine,
  BoqRoom,
  BoqSourceCounts,
  PlanBoq,
  PlanBoqQuery,
  PlanSource,
} from './index';

const zero = {
  user: 0,
  ai_estimate: 0,
  extracted: 0,
  calibrated: 0,
  sensor: 0,
  site_verified: 0,
};

const line: BoqLine = {
  id: 'r1:flooring',
  category: 'flooring',
  item: 'Floor finish area',
  quantity: 9.5,
  unit: 'sq_m',
  formula: 'Inside the wall faces',
  depends_on_state: 'estimated',
  source_counts: { ...zero, user: 4 },
  caution: false,
};

const room: BoqRoom = {
  room_id: 'r1',
  room_name: 'Bedroom',
  level_id: 'l1',
  level_name: null,
  status: 'measured',
  reason: null,
  lines: [line],
};

const boq: PlanBoq = {
  schema: BOQ_SCHEMA,
  plan_id: null,
  version: null,
  title: 'Flat 4B',
  generated_at: '2026-11-08T10:00:00.000Z',
  unit_preference: 'metric',
  rooms: [room],
  home_lines: [],
  notes: [],
  disclaimer: BOQ_DISCLAIMER,
};

const MONEY_KEYS = ['rate', 'price', 'amount', 'currency', 'rate_paise', 'amount_paise', 'wastage'];

describe('DS-056 bill of quantities contract (0.66.0)', () => {
  it('parses a valid BOQ', () => {
    expect(PlanBoq.parse(boq)).toEqual(boq);
  });

  it('refuses rate, price, amount and currency keys on a line, a room and the BOQ', () => {
    for (const key of MONEY_KEYS) {
      expect(BoqLine.safeParse({ ...line, [key]: 1 }).success, `line ${key}`).toBe(false);
      expect(BoqRoom.safeParse({ ...room, [key]: 1 }).success, `room ${key}`).toBe(false);
      expect(PlanBoq.safeParse({ ...boq, [key]: 1 }).success, `boq ${key}`).toBe(false);
    }
  });

  it('has no money word in any shape key', () => {
    const keys = [
      ...Object.keys(BoqLine.shape),
      ...Object.keys(BoqRoom.shape),
      ...Object.keys(PlanBoq.shape),
      ...Object.keys(BoqSourceCounts.shape),
    ];
    for (const k of keys)
      expect(k.split('_')).not.toEqual(
        expect.arrayContaining([
          expect.stringMatching(/^(rate|price|amount|currency|cost|wastage)$/),
        ]),
      );
  });

  it('counts sources for exactly the plan sources', () => {
    expect(Object.keys(BoqSourceCounts.shape).sort()).toEqual([...PlanSource.options].sort());
  });

  it('keeps the disclaimer fixed and refuses a negative quantity', () => {
    expect(PlanBoq.safeParse({ ...boq, disclaimer: 'Prices included' }).success).toBe(false);
    expect(BoqLine.safeParse({ ...line, quantity: -1 }).success).toBe(false);
    expect(BoqLine.safeParse({ ...line, unit: 'rupees' }).success).toBe(false);
  });

  it('labels every category', () => {
    for (const c of BoqCategory.options) expect(BOQ_CATEGORY_LABEL[c]).toBeTruthy();
  });

  it('reads the query: version as a whole number of 1 or more, units metric or imperial', () => {
    expect(PlanBoqQuery.parse({ version: '3', units: 'imperial' })).toEqual({
      version: 3,
      units: 'imperial',
    });
    expect(PlanBoqQuery.safeParse({ version: '0' }).success).toBe(false);
    expect(PlanBoqQuery.safeParse({ units: 'cubits' }).success).toBe(false);
    expect(PlanBoqQuery.safeParse({ currency: 'INR' }).success).toBe(false);
  });
});
