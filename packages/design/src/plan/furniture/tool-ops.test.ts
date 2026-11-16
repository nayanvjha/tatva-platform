import type { PlanFinding, PlanScene, PlanToolCall } from '@tatva/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { applyPlanCommands, runPlan, startPlanHistory, undoPlan } from '../commands';
import { createBlankPlan } from '../model';
import { engineFindings, isHardFinding } from '../hard-checks';
import { fcOptions } from '../robustness/arbitraries';
import { validatePlan } from '../validate';
import { checkToolStep } from '../tool-step';
import { PLAN_TOOL_COMMANDS } from '../tools';
import { APART_DOORS, APART_HOUSE, buildRoomHouse } from '../__fixtures__/room-plans';
import { bedroomPlan, piece } from '../__fixtures__/furniture-plans';
import { furnitureProblems } from './clearance';
import {
  FURNITURE_TOOLS,
  furnitureToolCommands,
  pieceSide,
  resolveFurnitureRef,
  seatNumberConflict,
} from './tool-ops';

const call = (name: string, args: Record<string, unknown>) => ({ name, args }) as PlanToolCall;
const run = (p: PlanScene, c: PlanToolCall, said = 'words') =>
  furnitureToolCommands(c as Parameters<typeof furnitureToolCommands>[0], p, said);

function twoBedrooms(): PlanScene {
  return applyPlanCommands(createBlankPlan('Two'), [
    {
      type: 'add_rect_room',
      x_mm: 0,
      y_mm: 0,
      w_mm: 4_000,
      h_mm: 3_600,
      name: 'Bedroom 1',
      room_type: 'bedroom',
    },
    {
      type: 'add_rect_room',
      x_mm: 4_000,
      y_mm: 0,
      w_mm: 4_000,
      h_mm: 3_600,
      name: 'Bedroom 2',
      room_type: 'bedroom',
    },
  ]);
}

describe('BF-091 furniture tools', () => {
  it('maps each tool to BF-090 command types only', () => {
    const plan = { ...bedroomPlan(), furniture: [piece('bed_double', 'f1', 2_000, 1_083)] };
    const calls: PlanToolCall[] = [
      call('place_furniture', { item: 'side_table', room: { type: 'bedroom' } }),
      call('move_furniture', { piece: { category: 'bed' }, to: { against: 'left' } }),
      call('rotate_furniture', { piece: { category: 'bed' }, by: 90 }),
      call('remove_furniture', { piece: { item: 'bed_double' } }),
      call('replace_furniture', { piece: { category: 'bed' }, with: 'bed_single' }),
      call('furnish_room', { room: { type: 'bedroom' }, style: 'standard' }),
    ];
    expect(calls.map((c) => c.name).sort()).toEqual([...FURNITURE_TOOLS].sort());
    for (const c of calls) {
      const r = run(plan, c, 'turn it 90 degrees');
      expect(r.ok, `${c.name} ${JSON.stringify(r)}`).toBe(true);
      if (!r.ok) continue;
      for (const cmd of r.commands) expect(PLAN_TOOL_COMMANDS[c.name]).toContain(cmd.type);
      expect(() => applyPlanCommands(plan, r.commands)).not.toThrow();
    }
  });

  it('place: adds the piece where the engine places it, with the section 8 lines', () => {
    const p = bedroomPlan();
    const r = run(p, call('place_furniture', { item: 'bed_king', room: { type: 'bedroom' } }));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.summary).toBe('Add King-size bed to Bedroom 1');
    expect(r.pieces[0]).toMatch(/^King-size bed, 6 ft 1 in x 6 ft 9 in, against the \w+ wall$/);
    expect(r.pieces).toContain('Generic, not a real product');
    expect(r.commands).toHaveLength(1);
  });

  it('place: a quoted count adds that many; an unquoted or invented count is refused', () => {
    const p = bedroomPlan();
    const two = run(
      p,
      call('place_furniture', {
        item: 'side_table',
        room: { type: 'bedroom' },
        count: { value: 2, quote: 'two side tables' },
      }),
      'add two side tables',
    );
    expect(two.ok && two.commands.filter((c) => c.type === 'add_furniture')).toHaveLength(2);
    const wrong = run(
      p,
      call('place_furniture', {
        item: 'side_table',
        room: { type: 'bedroom' },
        count: { value: 3, quote: 'two side tables' },
      }),
      'add two side tables',
    );
    expect(wrong).toMatchObject({ ok: false, reason_kind: 'invented_number' });
  });

  it('place: a seat number that is not the one said is refused', () => {
    expect(seatNumberConflict('add a four seater dining table', 'dining_6')).toBe(true);
    expect(seatNumberConflict('add a six seater dining table', 'dining_6')).toBe(false);
    expect(seatNumberConflict('add a dining table', 'dining_6')).toBe(false);
    const p = bedroomPlan();
    expect(
      run(
        p,
        call('place_furniture', { item: 'dining_6', room: { type: 'bedroom' } }),
        'a 4 seater dining table',
      ),
    ).toMatchObject({ ok: false, reason_kind: 'invented_number' });
  });

  it('place: a piece too big says why with the engine numbers', () => {
    const p = applyPlanCommands(createBlankPlan('Small'), [
      {
        type: 'add_rect_room',
        x_mm: 0,
        y_mm: 0,
        w_mm: 1_800,
        h_mm: 2_000,
        name: 'Bedroom 2',
        room_type: 'bedroom',
      },
    ]);
    const r = run(p, call('place_furniture', { item: 'bed_king', room: { type: 'bedroom' } }));
    expect(r).toMatchObject({ ok: false, reason_kind: 'no_space' });
    if (r.ok) return;
    expect(r.detail).toMatch(/^A King-size bed needs .+ so it does not fit\./);
    expect(r.pieces?.[0]).toMatch(/^Could not fit: King-size bed\. /);
  });

  it('place: an unknown room and an ambiguous room', () => {
    const p = bedroomPlan();
    expect(
      run(p, call('place_furniture', { item: 'sofa_3seat', room: { type: 'living' } })),
    ).toMatchObject({
      ok: false,
      reason_kind: 'unknown_room',
    });
    const two = twoBedrooms();
    const amb = run(two, call('place_furniture', { item: 'bed_king', room: { type: 'bedroom' } }));
    expect(amb).toMatchObject({ ok: false, reason_kind: 'ambiguous' });
  });

  it('a reference to more than one piece is a question, never a guess', () => {
    const p = twoBedrooms();
    const withBeds = applyPlanCommands(p, [
      { type: 'add_furniture', key: 'bed_double', room_id: p.rooms[0]!.id, id: 'f1' },
      { type: 'add_furniture', key: 'bed_single', room_id: p.rooms[1]!.id, id: 'f2' },
    ]);
    const r = resolveFurnitureRef(withBeds, { category: 'bed' });
    expect(r).toEqual({
      ok: false,
      kind: 'question',
      question: 'Which bed do you mean?',
      options: [
        { id: 'f1', label: 'Double bed in Bedroom 1' },
        { id: 'f2', label: 'Single bed in Bedroom 2' },
      ],
    });
    expect(resolveFurnitureRef(withBeds, { category: 'bed', room: { name: 'Bedroom 2' } })).toEqual(
      {
        ok: true,
        id: 'f2',
      },
    );
    expect(run(withBeds, call('remove_furniture', { piece: { category: 'bed' } }))).toMatchObject({
      ok: false,
      reason_kind: 'ambiguous',
      question: { text: 'Which bed do you mean?' },
    });
    expect(run(withBeds, call('remove_furniture', { piece: { category: 'sofa' } }))).toMatchObject({
      ok: false,
      reason_kind: 'unknown_room',
      detail: 'There is no sofa on the plan yet.',
    });
  });

  it('move: against a side, to the other wall, into another room; a locked piece refuses', () => {
    const p = applyPlanCommands(bedroomPlan(), [
      { type: 'add_furniture', key: 'wardrobe_2door', room_id: 'room1', id: 'f1' },
    ]);
    const f = p.furniture[0]!;
    const side = pieceSide(p, f.rotation_deg);
    const opposite = { front: 'back', back: 'front', left: 'right', right: 'left' }[
      side as 'front'
    ];
    const moved = run(
      p,
      call('move_furniture', { piece: { id: 'f1' }, to: { against: opposite } }),
    );
    expect(moved.ok).toBe(true);
    if (!moved.ok) return;
    const after = applyPlanCommands(p, moved.commands);
    expect(pieceSide(after, after.furniture[0]!.rotation_deg)).toBe(opposite);
    expect(after.furniture.map((x) => x.id)).toEqual(['f1']);
    const locked = applyPlanCommands(p, [{ type: 'set_furniture_lock', id: 'f1', locked: true }]);
    expect(
      run(locked, call('move_furniture', { piece: { id: 'f1' }, to: { against: opposite } })),
    ).toMatchObject({
      ok: false,
      reason_kind: 'lock',
    });
    const two = applyPlanCommands(twoBedrooms(), [
      { type: 'add_furniture', key: 'wardrobe_2door', room_id: 'room1', id: 'f1' },
    ]);
    const into = run(
      two,
      call('move_furniture', { piece: { id: 'f1' }, to: { room: { name: 'Bedroom 2' } } }),
    );
    expect(into.ok && into.summary).toBe('Move the two-door wardrobe to Bedroom 2');
  });

  it('move: a compass wall needs the facing', () => {
    const p = applyPlanCommands(bedroomPlan(), [
      { type: 'add_furniture', key: 'wardrobe_2door', room_id: 'room1', id: 'f1' },
    ]);
    expect(
      run(p, call('move_furniture', { piece: { id: 'f1' }, to: { against: 'north' } })),
    ).toMatchObject({
      ok: false,
      reason_kind: 'unsupported',
    });
    const faced = { ...p, facing: 'north' as const };
    expect(
      run(faced, call('move_furniture', { piece: { id: 'f1' }, to: { against: 'south' } })).ok,
    ).toBe(true);
  });

  it('rotate: a quarter turn; a stated degree that differs is refused', () => {
    const p = applyPlanCommands(bedroomPlan(), [
      { type: 'add_furniture', key: 'side_table', room_id: 'room1', id: 'f1' },
    ]);
    const r = run(
      p,
      call('rotate_furniture', { piece: { id: 'f1' }, by: 90 }),
      'turn the side table',
    );
    expect(r.ok && r.commands).toEqual([
      {
        type: 'rotate_furniture',
        id: 'f1',
        rotation_deg: (p.furniture[0]!.rotation_deg + 90) % 360,
      },
    ]);
    expect(
      run(p, call('rotate_furniture', { piece: { id: 'f1' }, by: 90 }), 'turn it 180 degrees'),
    ).toMatchObject({ ok: false, reason_kind: 'invented_number' });
  });

  it('remove and replace; replace refuses the same piece and a piece that does not fit', () => {
    const p = applyPlanCommands(bedroomPlan(), [
      { type: 'add_furniture', key: 'bed_double', room_id: 'room1', id: 'f1' },
    ]);
    const rm = run(p, call('remove_furniture', { piece: { category: 'bed' } }));
    expect(rm.ok && applyPlanCommands(p, rm.commands).furniture).toEqual([]);
    const rep = run(
      p,
      call('replace_furniture', { piece: { category: 'bed' }, with: 'bed_single' }),
    );
    expect(rep.ok).toBe(true);
    if (rep.ok)
      expect(applyPlanCommands(p, rep.commands).furniture[0]!.item.ref).toBe('bed_single');
    expect(
      run(p, call('replace_furniture', { piece: { id: 'f1' }, with: 'bed_double' })),
    ).toMatchObject({
      ok: false,
      reason_kind: 'unsupported',
    });
    const small = applyPlanCommands(createBlankPlan('Small'), [
      {
        type: 'add_rect_room',
        x_mm: 0,
        y_mm: 0,
        w_mm: 1_400,
        h_mm: 2_300,
        name: 'Bedroom 3',
        room_type: 'bedroom',
      },
      { type: 'add_furniture', key: 'bed_single', room_id: 'room1', id: 'f1' },
    ]);
    expect(
      run(small, call('replace_furniture', { piece: { id: 'f1' }, with: 'bed_king' })),
    ).toMatchObject({
      ok: false,
      reason_kind: 'no_space',
    });
  });

  it('a non-generic piece cannot be moved or replaced by words', () => {
    const base = { ...bedroomPlan(), furniture: [piece('bed_double', 'f1', 2_000, 1_083)] };
    const demo = {
      ...base,
      furniture: [
        {
          ...base.furniture[0]!,
          item: { ...base.furniture[0]!.item, kind: 'demo_template' as const },
        },
      ],
    };
    expect(
      run(demo, call('move_furniture', { piece: { id: 'f1' }, to: { against: 'back' } })),
    ).toMatchObject({
      ok: false,
      reason_kind: 'unsupported',
    });
  });

  it('furnish: the preview lists each piece; a room with no space lists only what could not fit', () => {
    const p = bedroomPlan();
    const r = run(p, call('furnish_room', { room: { type: 'bedroom' }, style: 'standard' }));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.summary).toBe('Furnish Bedroom 1 with 3 pieces');
    expect(r.pieces).toHaveLength(4);
    const tiny = applyPlanCommands(createBlankPlan('Tiny'), [
      {
        type: 'add_rect_room',
        x_mm: 0,
        y_mm: 0,
        w_mm: 800,
        h_mm: 800,
        name: 'Bedroom 9',
        room_type: 'bedroom',
      },
    ]);
    const none = run(tiny, call('furnish_room', { room: { type: 'bedroom' }, style: 'minimal' }));
    expect(none).toMatchObject({ ok: false, reason_kind: 'no_space' });
    if (!none.ok) for (const l of none.pieces ?? []) expect(l).toMatch(/^Could not fit: /);
    const bath = applyPlanCommands(createBlankPlan('Bath'), [
      {
        type: 'add_rect_room',
        x_mm: 0,
        y_mm: 0,
        w_mm: 2_000,
        h_mm: 2_000,
        name: 'Bath',
        room_type: 'bathroom',
      },
    ]);
    expect(
      run(bath, call('furnish_room', { room: { type: 'bathroom' }, style: 'standard' })),
    ).toMatchObject({
      ok: false,
      reason_kind: 'unsupported',
    });
  });

  it('runs through checkToolStep as one undo step', () => {
    const p = bedroomPlan();
    const step = checkToolStep(
      { name: 'furnish_room', args: { room: { type: 'bedroom' }, style: 'standard' } },
      p,
      'furnish the bedroom',
    );
    expect(step.ok).toBe(true);
    if (!step.ok) return;
    expect(step.proposal?.summary).toBe('Furnish Bedroom 1 with 3 pieces');
    expect(step.proposal?.lines).toEqual(step.pieces);
    const h = runPlan(startPlanHistory(p), step.commands);
    expect(h.present.furniture).toHaveLength(3);
    expect(undoPlan(h).present).toEqual(p);
    const refused = checkToolStep(
      { name: 'place_furniture', args: { item: 'bed_king', room: { type: 'living' } } },
      p,
      'add a king-size bed to the living room',
    );
    expect(refused).toMatchObject({ ok: false, stage: 'reference' });
    expect(
      checkToolStep(
        { name: 'place_furniture', args: { item: 'bed_king', room: { type: 'bedroom' }, x_mm: 5 } },
        p,
        'x',
      ),
    ).toMatchObject({ ok: false, stage: 'schema' });
  });

  it('a random plan plus a random furniture tool fails cleanly or keeps every hard check passing', () => {
    const plans: PlanScene[] = [
      bedroomPlan(),
      buildRoomHouse(),
      buildRoomHouse(APART_HOUSE, APART_DOORS),
    ].map((p) => ({ ...p, facing: 'east' as const }));
    const key = (f: PlanFinding) => `${f.rule_id}|${[...f.element_ids].sort().join(',')}`;
    const hard = (p: PlanScene) =>
      new Set([...validatePlan(p), ...engineFindings(p)].filter(isHardFinding).map(key));
    const items = ['bed_king', 'sofa_l', 'dining_6', 'wardrobe_3door', 'side_table', 'pooja_unit'];
    const sides = ['north', 'east', 'south', 'west', 'left', 'right', 'front', 'back'];
    let applied = 0;
    fc.assert(
      fc.property(
        fc.record({
          plan: fc.nat(),
          room: fc.nat(),
          item: fc.nat(),
          tool: fc.nat(),
          side: fc.nat(),
          by: fc.constantFrom(90 as const, 180 as const, 270 as const),
        }),
        (r) => {
          const base0 = plans[r.plan % plans.length]!;
          const room = base0.rooms[r.room % base0.rooms.length]!;
          const seeded = run(
            base0,
            call('furnish_room', { room: { id: room.id }, style: 'standard' }),
          );
          const base = seeded.ok ? applyPlanCommands(base0, seeded.commands) : base0;
          const target = base.furniture[0]?.id ?? 'none';
          const tools: PlanToolCall[] = [
            call('place_furniture', { item: items[r.item % items.length], room: { id: room.id } }),
            call('place_furniture', {
              item: items[r.item % items.length],
              room: { id: room.id },
              against: sides[r.side % sides.length],
            }),
            call('move_furniture', {
              piece: { id: target },
              to: { against: sides[r.side % sides.length] },
            }),
            call('rotate_furniture', { piece: { id: target }, by: r.by }),
            call('remove_furniture', { piece: { id: target } }),
            call('replace_furniture', {
              piece: { id: target },
              with: items[r.item % items.length],
            }),
            call('furnish_room', { room: { id: room.id }, style: 'minimal' }),
          ];
          const c = tools[r.tool % tools.length]!;
          const before = JSON.stringify(base);
          const step = checkToolStep(c, base, 'words');
          expect(JSON.stringify(base)).toBe(before);
          if (!step.ok) {
            expect(step.detail.length).toBeGreaterThan(0);
            return;
          }
          applied++;
          const after = applyPlanCommands(base, step.commands);
          expect([...hard(after)].sort()).toEqual([...hard(base)].sort());
          // Words never leave a new piece through a wall.
          const newIds = after.furniture
            .filter(
              (f) =>
                !base.furniture.some(
                  (b) =>
                    b.id === f.id &&
                    b.x_mm === f.x_mm &&
                    b.y_mm === f.y_mm &&
                    b.rotation_deg === f.rotation_deg,
                ),
            )
            .map((f) => f.id);
          const wall = furnitureProblems(after, room.level_id).filter(
            (x) => x.rule_id === 'PL-FURN-02' && x.element_ids.some((id) => newIds.includes(id)),
          );
          expect(wall).toEqual([]);
        },
      ),
      fcOptions(9091, 100),
    );
    expect(applied).toBeGreaterThan(10);
  });
});
