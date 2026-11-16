import { PlanToolCall } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { VERIFIED_BED } from '../__fixtures__/catalogue-plans';
import { bedroomPlan } from '../__fixtures__/furniture-plans';
import { applyPlanCommands } from '../commands';
import { planToolStep } from '../tool-step';
import { CATALOGUE_COPY, type CatalogueFurnitureEntry, productLine } from './catalogue';
import { FurnitureCommandError } from './commands';
import { furnishRoom } from './furnish';
import { furnitureToolCommands } from './tool-ops';

const DEMO_BED: CatalogueFurnitureEntry = {
  ...VERIFIED_BED,
  catalogue_id: '11111111-1111-4111-8111-111111111111',
  product: 'Demo bed',
  verified: false,
};
const WARDROBE: CatalogueFurnitureEntry = {
  ...VERIFIED_BED,
  catalogue_id: '22222222-2222-4222-8222-222222222222',
  product_id: '22222222-2222-4222-8222-aaaaaaaaaaaa',
  product: 'Teak wardrobe',
  category: 'wardrobe',
  width_mm: 1_200,
  depth_mm: 600,
  height_mm: 2_100,
  front_access: 'hinged_doors',
};
const HUGE_WARDROBE: CatalogueFurnitureEntry = {
  ...WARDROBE,
  catalogue_id: '00000000-2222-4222-8222-222222222222',
  product: 'Huge wardrobe',
  width_mm: 9_000,
};
const CATALOGUE = [VERIFIED_BED, DEMO_BED, WARDROBE, HUGE_WARDROBE];

type Place = Extract<PlanToolCall, { name: 'place_furniture' }>;
const place = (item: unknown, roomId: string) =>
  PlanToolCall.parse({ name: 'place_furniture', args: { item, room: { id: roomId } } }) as Place;

describe('a catalogue product goes through the one placement path (DS-035, D-BF-0921)', () => {
  it('a catalogue id resolves to its verified size, placed by add_furniture', () => {
    const p = bedroomPlan();
    const room = p.rooms[0]!.id;
    const r = furnitureToolCommands(
      place({ catalogue_id: VERIFIED_BED.catalogue_id }, room),
      p,
      'add the panel bed',
      {
        catalogue: CATALOGUE,
      },
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.commands.map((c) => c.type)).toEqual(['add_furniture']);
    const after = applyPlanCommands(p, r.commands);
    const bed = after.furniture[0]!;
    expect(bed.size).toEqual({
      width_mm: 1_620,
      depth_mm: 2_100,
      height_mm: 900,
      source: 'catalogue_listed',
      note: 'Size confirmed by the maker',
    });
    expect(bed.item.label).toBe('Example Maker Panel bed');
    // The same place a generic piece of that size would get (one engine).
    const generic = furnitureToolCommands(place('bed_queen', room), p, 'add a queen-size bed');
    expect(generic.ok).toBe(true);
  });

  it('refuses an unknown id and a demo-only id with a reason; old generic calls still work', () => {
    const p = bedroomPlan();
    const room = p.rooms[0]!.id;
    const unknown = furnitureToolCommands(
      place({ catalogue_id: '99999999-9999-4999-8999-999999999999' }, room),
      p,
      'add it',
      { catalogue: CATALOGUE },
    );
    expect(unknown).toMatchObject({ ok: false, detail: CATALOGUE_COPY.unknown });
    const demo = furnitureToolCommands(
      place({ catalogue_id: DEMO_BED.catalogue_id }, room),
      p,
      'add it',
      {
        catalogue: CATALOGUE,
      },
    );
    expect(demo).toMatchObject({ ok: false, detail: CATALOGUE_COPY.demo_only });
    // Without the catalogue list every id is unknown.
    expect(
      furnitureToolCommands(place({ catalogue_id: VERIFIED_BED.catalogue_id }, room), p, 'add it'),
    ).toMatchObject({ ok: false });
    expect(furnitureToolCommands(place('bed_double', room), p, 'add a double bed').ok).toBe(true);
  });

  it('the command itself refuses a demo-only entry and a size typed out of range', () => {
    const p = bedroomPlan();
    const room = p.rooms[0]!.id;
    expect(() =>
      applyPlanCommands(p, [{ type: 'add_furniture', catalogue: DEMO_BED, room_id: room }]),
    ).toThrow(FurnitureCommandError);
    expect(() =>
      applyPlanCommands(p, [
        {
          type: 'add_furniture',
          own: { label: 'Too big', category: 'sofa', width_mm: 5, depth_mm: 900, height_mm: 800 },
          room_id: room,
        },
      ]),
    ).toThrow(CATALOGUE_COPY.own_size);
    expect(() =>
      applyPlanCommands(p, [
        { type: 'add_furniture', key: 'bed_double', catalogue: VERIFIED_BED, room_id: room },
      ]),
    ).toThrow(FurnitureCommandError);
  });

  it('runs through planToolStep with the catalogue option', () => {
    const p = bedroomPlan();
    const r = planToolStep(
      place({ catalogue_id: WARDROBE.catalogue_id }, p.rooms[0]!.id),
      p,
      'add the wardrobe',
      {
        catalogue: CATALOGUE,
      },
    );
    expect(r.ok).toBe(true);
  });

  it('words the product line with brand, product and sizes', () => {
    expect(productLine(VERIFIED_BED, (mm) => `${mm} mm`)).toBe(
      'Example Maker Panel bed, 1620 mm x 2100 mm x 900 mm',
    );
  });
});

describe('auto-furnish with real products (DS-036, D-BF-0926)', () => {
  it('picks verified products only when real products are chosen, and says what got a generic piece', () => {
    const p = bedroomPlan();
    const room = p.rooms[0]!.id;
    const generic = furnishRoom(p, room, 'standard');
    expect(generic.placed.every((x) => !x.catalogue)).toBe(true);
    expect(generic.generic_instead).toEqual([]);
    const real = furnishRoom(p, room, 'standard', undefined, { catalogue: CATALOGUE });
    const cats = real.placed.map((x) => x.catalogue?.product ?? `generic ${x.item.key}`);
    expect(cats[0]).toBe('Panel bed');
    // The huge wardrobe does not fit; the teak one does. Never the demo bed.
    expect(cats).toContain('Teak wardrobe');
    expect(cats).not.toContain('Demo bed');
    expect(cats).not.toContain('Huge wardrobe');
    // No side table in the catalogue: a generic piece, and it says so.
    expect(real.generic_instead.map((g) => g.reason)).toEqual([
      'There is no real side table in the catalogue yet, so a generic piece is used.',
    ]);
    const after = applyPlanCommands(p, real.commands);
    expect(after.furniture.filter((f) => f.size.source === 'catalogue_listed')).toHaveLength(2);
  });

  it('is deterministic whatever order the catalogue arrives in', () => {
    const p = bedroomPlan();
    const room = p.rooms[0]!.id;
    const a = furnishRoom(p, room, 'standard', undefined, { catalogue: CATALOGUE });
    const b = furnishRoom(p, room, 'standard', undefined, { catalogue: [...CATALOGUE].reverse() });
    expect(JSON.stringify(b)).toBe(JSON.stringify(a));
  });

  it('the furnish_room tool takes the choice and lists what did not fit', () => {
    const p = bedroomPlan();
    const call = PlanToolCall.parse({
      name: 'furnish_room',
      args: { room: { id: p.rooms[0]!.id }, style: 'standard', products: 'real' },
    }) as Extract<PlanToolCall, { name: 'furnish_room' }>;
    const r = furnitureToolCommands(call, p, 'furnish the bedroom', { catalogue: CATALOGUE });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.pieces).toContain('Verified product');
    expect(r.pieces).toContain('Generic, not a real product');
    expect(r.pieces.some((l) => l.includes('no real side table'))).toBe(true);
    const plain = furnitureToolCommands(
      { ...call, args: { ...call.args, products: 'generic' } },
      p,
      'furnish',
      {
        catalogue: CATALOGUE,
      },
    );
    expect(plain.ok && plain.pieces).not.toContain('Verified product');
  });
});
