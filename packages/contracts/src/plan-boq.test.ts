import { describe, expect, it } from 'vitest';
import {
  BOQ_CATEGORY_LABEL,
  BOQ_DISCLAIMER,
  BOQ_SCHEMA,
  BoqCategory,
  BoqLine,
  BoqRoom,
  BoqSourceCounts,
  FINISH_NONE_LABEL,
  FinishScheduleSurface,
  MaterialBoqLine,
  PlanBoq,
  PlanRoom,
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

describe('W2.08 finish schedule and material BOQ contracts', () => {
  const counts = {
    user: 1,
    ai_estimate: 0,
    extracted: 0,
    calibrated: 0,
    sensor: 0,
    site_verified: 0,
  };
  const oldLine = {
    id: 'r1:flooring',
    category: 'flooring',
    item: 'Floor finish area',
    quantity: 12,
    unit: 'sq_m',
    formula: 'Inside the wall faces',
    depends_on_state: 'estimated',
    source_counts: counts,
    caution: false,
  };

  it('still parses an old BOQ line without finish_id or surface_ref', () => {
    expect(BoqLine.safeParse(oldLine).success).toBe(true);
    expect(
      BoqLine.safeParse({ ...oldLine, finish_id: 'marble-white', surface_ref: 'room:r1:floor' })
        .success,
    ).toBe(true);
    expect(BoqLine.safeParse({ ...oldLine, finish_id: null }).success).toBe(true);
  });

  it('refuses any money key on a line, a material line or a schedule surface (strict)', () => {
    for (const key of ['rate', 'amount', 'price', 'currency', 'wastage'])
      expect(BoqLine.safeParse({ ...oldLine, [key]: 1 }).success).toBe(false);
    const material = {
      id: 'flooring:marble-white',
      category: 'flooring',
      finish_id: 'marble-white',
      finish_label: 'White marble',
      quantity: 12,
      unit: 'sq_m',
      raw_mm: 12_000_000,
      caution: false,
      rooms: [],
    };
    expect(MaterialBoqLine.safeParse(material).success).toBe(true);
    expect(MaterialBoqLine.safeParse({ ...material, rate: 100 }).success).toBe(false);
    const surface = {
      surface_ref: 'room:r1:floor',
      surface: 'floor',
      band: 'full',
      wall_id: null,
      finish_id: null,
      finish_label: FINISH_NONE_LABEL,
      finish_from: 'none',
      length_mm: null,
      height_mm: null,
      gross_mm2: 1,
      openings_mm2: 0,
      net_mm2: 1,
      area: 0,
      unit: 'sq_m',
      skirting_mm: null,
      skirting: null,
      skirting_unit: null,
      formula: 'Inside the wall faces',
    };
    expect(FinishScheduleSurface.safeParse(surface).success).toBe(true);
    expect(FinishScheduleSurface.safeParse({ ...surface, amount: 5 }).success).toBe(false);
  });

  it('takes group room or material, and refuses anything else (AC-06)', () => {
    expect(PlanBoqQuery.parse({ group: 'material' })).toEqual({ group: 'material' });
    expect(PlanBoqQuery.safeParse({ group: 'colour' }).success).toBe(false);
  });

  it('keeps old rooms valid and checks face finishes and the dado shape', () => {
    const room = {
      id: 'r1',
      level_id: 'l1',
      name: 'Living',
      type: 'living',
      anchor: { x_mm: 0, y_mm: 0 },
      finishes: null,
    };
    expect(PlanRoom.safeParse(room).success).toBe(true);
    expect(
      PlanRoom.safeParse({
        ...room,
        face_finishes: { 'w1:0': 'paint-olive' },
        dado: { height_mm: 1_200, finish: 'paint-ivory' },
      }).success,
    ).toBe(true);
    expect(PlanRoom.safeParse({ ...room, face_finishes: { wall: 'paint-olive' } }).success).toBe(
      false,
    );
    expect(
      PlanRoom.safeParse({ ...room, dado: { height_mm: 0, finish: 'paint-ivory' } }).success,
    ).toBe(false);
  });
});
