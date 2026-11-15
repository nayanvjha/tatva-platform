import { describe, expect, it } from 'vitest';
import { ROOM_MINIMUMS } from '../../rules';
import { CITY_ROOM_OVERRIDES, roomMinimumFor, roomSizeGuide, ROOM_TABLE } from './rooms';
import { typologyTargetMm2 } from './typologies';

describe('DS-051 reviewed room table', () => {
  it('keeps every regulation minimum equal to ROOM_MINIMUMS (HBC 2017 7.4)', () => {
    for (const r of Object.values(ROOM_TABLE)) {
      const rule = ROOM_MINIMUMS[r.type];
      // BF-044: the car porch cites the HBC garage row, which is not a room minimum rule.
      if (r.key === 'parking') {
        expect(r.min_source).toEqual({
          source_id: 'hbc-2017',
          clause: 'Table 7.4(1), garage (RM-08 in TATVA-DOCS/24 research/06)',
        });
        continue;
      }
      if (r.min_basis === 'regulation') {
        expect(rule, r.key).toBeDefined();
        expect(r.min_area_mm2).toBe(rule!.min_area_mm2);
        expect(r.min_width_mm).toBe(rule!.min_width_mm);
        expect(r.min_source).toEqual({
          source_id: 'hbc-2017',
          clause: `Table 7.4(1), ${rule!.id}`,
        });
      } else {
        expect(rule, r.key).toBeUndefined();
        expect(r.min_source.source_id).toBe('tatva-assumption');
      }
    }
  });

  it('labels every target a Tatva assumption with a reason', () => {
    for (const r of Object.values(ROOM_TABLE)) {
      expect(r.target_source.source_id).toBe('tatva-assumption');
      expect((r.target_source as { reason: string }).reason.length).toBeGreaterThan(20);
    }
  });

  it('keeps the PS-1 values (a moved table, not a changed one)', () => {
    expect(
      Object.values(ROOM_TABLE).map((r) => [
        r.key,
        r.target_area_mm2,
        r.min_area_mm2,
        r.min_width_mm,
      ]),
    ).toMatchInlineSnapshot(`
      [
        [
          "living",
          17000000,
          9500000,
          2400,
        ],
        [
          "dining",
          10000000,
          9500000,
          2400,
        ],
        [
          "kitchen",
          7500000,
          5500000,
          1800,
        ],
        [
          "master_bedroom",
          14000000,
          9500000,
          2400,
        ],
        [
          "bedroom",
          11500000,
          9500000,
          2400,
        ],
        [
          "kids_bedroom",
          10500000,
          9500000,
          2400,
        ],
        [
          "bath_attached",
          3800000,
          1800000,
          1200,
        ],
        [
          "bath_common",
          3400000,
          1800000,
          1200,
        ],
        [
          "pooja",
          2400000,
          1200000,
          1000,
        ],
        [
          "study",
          9500000,
          9500000,
          2400,
        ],
        [
          "utility",
          3200000,
          1800000,
          1200,
        ],
        [
          "store",
          2600000,
          1500000,
          1000,
        ],
        [
          "balcony",
          4500000,
          2500000,
          1200,
        ],
        [
          "foyer",
          4000000,
          2500000,
          1500,
        ],
        [
          "passage",
          0,
          0,
          1000,
        ],
        [
          "parking",
          14850000,
          14850000,
          2750,
        ],
      ]
    `);
  });

  it('applies a city override only when the plan names that city', () => {
    expect(Object.keys(CITY_ROOM_OVERRIDES)).toEqual([]);
    const overrides = {
      'test-city': {
        kitchen: {
          min_area_mm2: 6_000_000,
          min_width_mm: 2_000,
          source: { source_id: 'mbbl-2016' },
        },
      },
    };
    expect(roomMinimumFor('kitchen', null, overrides)).toBe(ROOM_MINIMUMS.kitchen);
    expect(roomMinimumFor('kitchen', 'other-city', overrides)).toBe(ROOM_MINIMUMS.kitchen);
    const city = roomMinimumFor('kitchen', 'test-city', overrides)!;
    expect(city.min_area_mm2).toBe(6_000_000);
    expect(city.id).toBe('RM-02');
    expect(city.source).toContain('test-city');
    expect(roomMinimumFor('bedroom', 'test-city', overrides)).toBe(ROOM_MINIMUMS.bedroom);
  });

  it('gives the inspector a size guide with a basis badge', () => {
    const k = roomSizeGuide('kitchen')!;
    expect(k.min_badge).toBe('Regulation');
    expect(k.min_source).toContain('Haryana Building Code 2017');
    expect(k.target_badge).toBe('Tatva guide');
    expect(roomSizeGuide('pooja')!.min_badge).toBe('Tatva guide');
    expect(roomSizeGuide('other')).toBeNull();
    expect(roomSizeGuide('living', null, 'villa', typologyTargetMm2)!.target_area_mm2).toBe(
      20_000_000,
    );
  });
});
