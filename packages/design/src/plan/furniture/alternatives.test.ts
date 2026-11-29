import { PlanToolCall } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { VERIFIED_BED } from '../__fixtures__/catalogue-plans';
import { bedroomPlan } from '../__fixtures__/furniture-plans';
import { ALTERNATIVES_COPY, productAlternatives } from './alternatives';
import type { CatalogueFurnitureEntry } from './catalogue';
import { furnitureToolCommands } from './tool-ops';

const bed = (id: string, product: string, w: number, d: number, verified = true) =>
  ({
    ...VERIFIED_BED,
    catalogue_id: `${id}0000000-0000-4000-8000-000000000000`,
    product,
    width_mm: w,
    depth_mm: d,
    verified,
  }) satisfies CatalogueFurnitureEntry;

// The bedroom is 4,000 x 3,500 inside the wall lines.
const GIANT = bed('a', 'Giant bed', 5_000, 4_000);
const KING = bed('b', 'King bed', 1_930, 2_100);
const SINGLE = bed('c', 'Single bed', 1_000, 2_000);
const DEMO_KING = bed('d', 'Demo king', 1_900, 2_100, false);
const TOO_BIG = bed('e', 'Too big too', 4_900, 3_900);
const WARDROBE = { ...bed('f', 'Wardrobe', 1_200, 600), category: 'wardrobe' as const };
const CATALOGUE = [GIANT, SINGLE, KING, DEMO_KING, TOO_BIG, WARDROBE, VERIFIED_BED];

type Place = Extract<PlanToolCall, { name: 'place_furniture' }>;
const place = (catalogue_id: string, room: string) =>
  PlanToolCall.parse({
    name: 'place_furniture',
    args: { item: { catalogue_id }, room: { id: room } },
  }) as Place;

describe('IE-M1b: alternatives for a product that does not fit', () => {
  it('names verified same-category products that fit, closest in size first', () => {
    const p = bedroomPlan();
    const alts = productAlternatives(p, p.rooms[0]!.id, GIANT, CATALOGUE);
    expect(alts.map((a) => a.entry.product)).toEqual(['King bed', 'Panel bed', 'Single bed']);
    for (let i = 1; i < alts.length; i++)
      expect(alts[i]!.size_difference_mm).toBeGreaterThanOrEqual(alts[i - 1]!.size_difference_mm);
  });

  it('leaves out demo-only, other categories, ones that do not fit and the product itself', () => {
    const p = bedroomPlan();
    const names = productAlternatives(p, p.rooms[0]!.id, GIANT, CATALOGUE).map(
      (a) => a.entry.product,
    );
    for (const no of ['Demo king', 'Wardrobe', 'Too big too', 'Giant bed'])
      expect(names).not.toContain(no);
  });

  it('is capped and deterministic', () => {
    const p = bedroomPlan();
    const room = p.rooms[0]!.id;
    expect(productAlternatives(p, room, GIANT, CATALOGUE, 1)).toHaveLength(1);
    const reversed = [...CATALOGUE].reverse();
    expect(productAlternatives(p, room, GIANT, reversed)).toEqual(
      productAlternatives(p, room, GIANT, CATALOGUE),
    );
  });

  it('the refusal lists the alternatives and the plan is unchanged (no swap)', () => {
    const p = bedroomPlan();
    const r = furnitureToolCommands(
      place(GIANT.catalogue_id, p.rooms[0]!.id),
      p,
      'add the giant bed',
      {
        catalogue: CATALOGUE,
      },
    );
    expect(r).toMatchObject({ ok: false, reason_kind: 'no_space' });
    if (r.ok) return;
    expect(r.pieces?.[1]).toBe(ALTERNATIVES_COPY.intro);
    expect(r.pieces?.slice(2).map((l) => l.split(' (')[0])).toEqual([
      'Example Maker King bed',
      'Example Maker Panel bed',
      'Example Maker Single bed',
    ]);
  });

  it('with no fitting alternative the refusal is as before', () => {
    const p = bedroomPlan();
    const r = furnitureToolCommands(
      place(GIANT.catalogue_id, p.rooms[0]!.id),
      p,
      'add the giant bed',
      {
        catalogue: [GIANT, TOO_BIG, DEMO_KING],
      },
    );
    expect(r).toMatchObject({ ok: false, reason_kind: 'no_space' });
    if (r.ok) return;
    expect(r.pieces).toHaveLength(1);
  });
});
