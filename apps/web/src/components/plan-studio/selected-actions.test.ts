import type { PlanScene } from '@tatva/contracts';
import { DOOR_WIDTH, PLAN_MATERIALS } from '@tatva/design';
import { describe, expect, it } from 'vitest';
import {
  type ActionBuild,
  type ActionStep,
  actionsFor,
  hasTool,
  OPENING_STEP_MM,
  readTypedSize,
  ROOM_PRESETS,
  SELECTED_COPY,
  thingHeading,
} from './selected-actions';
import { cardPlan } from './selected-test-fixtures';

const bedroomId = (p: PlanScene) => p.rooms.find((r) => r.name === 'Bedroom 2')!.id;
const doorOf = (p: PlanScene) => p.openings.find((o) => o.kind === 'door')!;
const windowOf = (p: PlanScene) => p.openings.find((o) => o.kind === 'window')!;
const step = (steps: readonly ActionStep[], id: string) => steps.find((s) => s.id === id)!;
const chip = (s: ActionStep, label: string) => s.choices!.find((c) => c.label === label)!;
const tool = (b: ActionBuild) => {
  if (b.kind !== 'tool') throw new Error(`expected a tool call, got ${b.kind}`);
  return b;
};
const commands = (b: ActionBuild) => {
  if (b.kind !== 'commands') throw new Error(`expected commands, got ${b.kind}`);
  return b;
};

describe('actionsFor: a room (BF-061 item 3)', () => {
  const p = cardPlan();
  const id = bedroomId(p);
  const steps = actionsFor(p, { kind: 'room', id }, 'imperial');

  it('lists the room actions in order, with "Add furniture" hidden while the furniture switch is off', () => {
    // BF-091: the furniture tools exist now; the card still offers "Add furniture" only with the
    // PLAN_STUDIO_FURNITURE switch on (BF-090, D-BF-0906).
    expect(hasTool('place_furniture')).toBe(true);
    expect(hasTool('set_room_finish')).toBe(true);
    expect(steps.map((s) => s.label)).toEqual([
      'Make bigger',
      'Make smaller',
      'Change shape',
      "Change this room's finish",
      'Explain this room',
    ]);
  });

  it.each([
    ['room.bigger', 'grow', 'bigger'],
    ['room.smaller', 'shrink', 'smaller'],
  ] as const)(
    '%s builds resize_room_by on both sides, the quote being the chip label',
    (sid, change, how) => {
      const s = step(steps, sid);
      expect(s.choices!.map((c) => c.label)).toEqual(['1 ft', '2 ft']);
      expect(s.typed).toBeTypeOf('function');
      for (const label of ['1 ft', '2 ft']) {
        const b = tool(chip(s, label).build!());
        expect(b.calls).toEqual([
          {
            name: 'resize_room_by',
            args: {
              room: { id },
              side: 'both',
              change,
              by: { value: Number(label[0]), unit: 'ft', quote: label },
            },
          },
        ]);
        expect(b.said).toBe(label);
        expect(b.words).toBe(`make Bedroom 2 ${how} by ${label}`);
      }
    },
  );

  it('offers millimetre presets to a metric person', () => {
    const metric = step(actionsFor(p, { kind: 'room', id }, 'metric'), 'room.bigger');
    expect(metric.choices!.map((c) => c.label)).toEqual(['300 mm', '600 mm']);
    const b = tool(chip(metric, '600 mm').build!());
    expect(b.calls[0]!.args).toMatchObject({ by: { value: 600, unit: 'mm', quote: '600 mm' } });
    expect(ROOM_PRESETS.metric.map((l) => l.quote)).toEqual(['300 mm', '600 mm']);
  });

  it('"Type a size" builds the same call with the typed words as the quote', () => {
    const typed = readTypedSize('2 ft 6 in')!;
    const b = tool(step(steps, 'room.bigger').typed!(typed));
    expect(b.calls[0]!.args).toMatchObject({
      side: 'both',
      change: 'grow',
      by: { value: 2, unit: 'ft', inches: 6, quote: '2 ft 6 in' },
    });
    expect(b.said).toBe('2 ft 6 in');
  });

  it('"Change shape" asks Wider or Deeper, says rooms stay rectangular, and grows one side', () => {
    const shape = step(steps, 'room.shape');
    expect(shape.note).toBe('Rooms stay rectangular for now.');
    expect(shape.choices!.map((c) => c.label)).toEqual(['Wider', 'Deeper']);
    const wider = tool(chip(chip(shape, 'Wider'), '1 ft').build!());
    expect(wider.calls.map((c) => (c.args as { side: string }).side)).toEqual(['east', 'west']);
    expect(wider.calls[0]).toMatchObject({
      name: 'resize_room_by',
      args: { change: 'grow', by: { quote: '1 ft' } },
    });
    const deeper = tool(chip(chip(shape, 'Deeper'), '2 ft').build!());
    expect(deeper.calls.map((c) => (c.args as { side: string }).side)).toEqual(['south', 'north']);
    expect(chip(shape, 'Deeper').typed).toBeTypeOf('function');
  });

  it('"Change this room\'s finish" offers Floor and Walls, at most eight swatches each, through set_room_finish', () => {
    const fin = step(steps, 'room.finish');
    expect(fin.choices!.map((c) => c.label)).toEqual(['Floor', 'Walls']);
    const [floor, walls] = fin.choices!;
    const floors = PLAN_MATERIALS.filter((m) => m.surface === 'floor');
    const wallMats = PLAN_MATERIALS.filter((m) => m.surface === 'wall');
    expect(floor!.choices!.map((c) => c.label)).toEqual(floors.map((m) => m.label));
    expect(walls!.choices!.map((c) => c.label)).toEqual(wallMats.map((m) => m.label));
    for (const c of [...floor!.choices!, ...walls!.choices!]) expect(c.swatch).toMatch(/^#/);
    expect(floor!.choices!.length).toBeLessThanOrEqual(8);
    expect(walls!.choices!.length).toBeLessThanOrEqual(8);
    const b = tool(floor!.choices![1]!.build!());
    expect(b.calls).toEqual([
      {
        name: 'set_room_finish',
        args: { room: { id }, surface: 'floor', material_id: floors[1]!.id },
      },
    ]);
    const w = tool(walls!.choices![0]!.build!());
    expect(w.calls[0]!.args).toMatchObject({ surface: 'wall', material_id: wallMats[0]!.id });
    expect(JSON.stringify(b)).not.toContain('set_finish"');
  });

  it('"Explain this room" is an explanation, not a change', () => {
    const e = step(steps, 'room.explain');
    expect(e.explain).toBe(true);
    expect(e.build).toBeUndefined();
  });

  it('the heading is the room name and its size in the person units', () => {
    expect(thingHeading(p, { kind: 'room', id }, 'imperial')).toEqual({
      name: 'Bedroom 2',
      detail: '11 ft 10 in x 11 ft 10 in',
    });
    expect(thingHeading(p, { kind: 'room', id }, 'metric')!.detail).toBe('3.6 m x 3.6 m');
  });
});

describe('actionsFor: a door (BF-061 item 4)', () => {
  const p = cardPlan();
  const door = doorOf(p);
  const steps = actionsFor(p, { kind: 'opening', id: door.id }, 'imperial');

  it('lists Move, Change direction, Change width and Remove', () => {
    expect(steps.map((s) => s.label)).toEqual([
      'Move',
      'Change direction',
      'Change width',
      'Remove',
    ]);
  });

  it('Move slides the door one step along its wall, clamped to the wall', () => {
    const move = step(steps, 'door.move');
    expect(move.choices!.map((c) => c.label)).toEqual(['Slide left', 'Slide right']);
    const offsets = ['Slide left', 'Slide right'].map((l) => {
      const b = commands(chip(move, l).build!());
      expect(b.commands).toHaveLength(1);
      const c = b.commands[0]!;
      if (c.type !== 'update_opening') throw new Error('not update_opening');
      expect(Object.keys(c.patch)).toEqual(['offset_mm']);
      return c.patch.offset_mm!;
    });
    expect(Math.abs(offsets[0]! - door.offset_mm)).toBe(OPENING_STEP_MM.imperial);
    expect(Math.abs(offsets[1]! - door.offset_mm)).toBe(OPENING_STEP_MM.imperial);
    expect(offsets[0]).not.toBe(offsets[1]);
    // At the end of the wall, it says so instead of moving.
    const atEnd = {
      ...p,
      openings: p.openings.map((o) => (o.id === door.id ? { ...o, offset_mm: 500 } : o)),
    };
    const builds = ['Slide left', 'Slide right'].map((l) =>
      chip(step(actionsFor(atEnd, { kind: 'opening', id: door.id }, 'imperial'), 'door.move'), l)
        .build!(),
    );
    expect(
      builds.some(
        (b) =>
          b.kind === 'refused' ||
          (b.kind === 'commands' &&
            (b.commands[0] as { patch: { offset_mm: number } }).patch.offset_mm >= 500),
      ),
    ).toBe(true);
  });

  it('Change direction flips the side the door opens into', () => {
    const b = commands(step(steps, 'door.direction').build!());
    expect(b.commands).toEqual([
      { type: 'update_opening', id: door.id, patch: { side: door.side === 1 ? -1 : 1 } },
    ]);
  });

  it('Change width offers the engine door widths only, in the person units', () => {
    const w = step(steps, 'door.width');
    const widths = [...new Set(Object.values(DOOR_WIDTH))].sort((a, b) => a - b);
    expect(w.choices!.map((c) => c.label)).toEqual(['2 ft 6 in', '2 ft 11 in', '3 ft 3 in']);
    expect(w.choices!.map((c) => Number(c.id))).toEqual(widths);
    expect(w.choices!.find((c) => c.current)?.id).toBe(String(door.width_mm));
    const b = commands(chip(w, '3 ft 3 in').build!());
    expect(b.commands[0]).toMatchObject({
      type: 'update_opening',
      id: door.id,
      patch: { width_mm: 1_000 },
    });
  });

  it('Remove removes this door only', () => {
    expect(commands(step(steps, 'door.remove').build!()).commands).toEqual([
      { type: 'remove_opening', id: door.id },
    ]);
  });

  it('the heading names the rooms on both sides and the width', () => {
    const h = thingHeading(p, { kind: 'opening', id: door.id }, 'imperial')!;
    expect(h.name).toBe('Door');
    // A kitchen door takes the engine's wet-room width (750 mm).
    expect(h.detail).toMatch(
      /^Between the (kitchen and the Bedroom 2|Bedroom 2 and the kitchen), 2 ft 6 in wide$/,
    );
  });
});

describe('actionsFor: a window (BF-061 item 5)', () => {
  const p = cardPlan();
  const win = windowOf(p);
  const steps = actionsFor(p, { kind: 'opening', id: win.id }, 'imperial');

  it('lists Move, Make wider, Make narrower and Remove', () => {
    expect(steps.map((s) => s.label)).toEqual(['Move', 'Make wider', 'Make narrower', 'Remove']);
  });

  it('Make wider and Make narrower change the width by one step through update_opening', () => {
    const wider = commands(step(steps, 'window.wider').build!());
    expect(wider.commands[0]).toMatchObject({
      type: 'update_opening',
      id: win.id,
      patch: { width_mm: win.width_mm + OPENING_STEP_MM.imperial },
    });
    const narrower = commands(step(steps, 'window.narrower').build!());
    expect(narrower.commands[0]).toMatchObject({
      patch: { width_mm: win.width_mm - OPENING_STEP_MM.imperial },
    });
    expect(wider.words).toBe('make the window wider by 1 ft');
  });

  it('a window cannot go under the engine limit or past its wall', () => {
    const tiny = {
      ...p,
      openings: p.openings.map((o) => (o.id === win.id ? { ...o, width_mm: 600 } : o)),
    };
    const b = step(actionsFor(tiny, { kind: 'opening', id: win.id }, 'imperial'), 'window.narrower')
      .build!();
    expect(b).toMatchObject({
      kind: 'refused',
      reason: 'The window is already as narrow as Tatva allows.',
    });
    const wide = {
      ...p,
      openings: p.openings.map((o) => (o.id === win.id ? { ...o, width_mm: 3_500 } : o)),
    };
    const w = step(actionsFor(wide, { kind: 'opening', id: win.id }, 'imperial'), 'window.wider')
      .build!();
    expect(w).toMatchObject({ kind: 'refused', reason: SELECTED_COPY['selected.no_fit'] });
  });

  it('a measured window size is marked, so Apply stays off', () => {
    const measured = {
      ...p,
      openings: p.openings.map((o) =>
        o.id === win.id
          ? { ...o, provenance: { ...o.provenance, source: 'site_verified' as const } }
          : o,
      ),
    };
    const b = commands(
      step(actionsFor(measured, { kind: 'opening', id: win.id }, 'imperial'), 'window.wider')
        .build!(),
    );
    expect(b.measured).toBe(true);
  });

  it('Remove removes this window only', () => {
    expect(commands(step(steps, 'window.remove').build!()).commands).toEqual([
      { type: 'remove_opening', id: win.id },
    ]);
  });
});

describe('actionsFor: furniture (BF-061 item 6)', () => {
  it('is empty: changes to a piece are made by words or in Advanced (BF-091)', () => {
    expect(hasTool('place_furniture')).toBe(true);
    expect(actionsFor(cardPlan(), { kind: 'furniture', id: 'f1' }, 'imperial')).toEqual([]);
  });
});

describe('readTypedSize (BF-061 item 9)', () => {
  it('reads a size with a unit, the quote being the typed words', () => {
    expect(readTypedSize('2 ft')).toEqual({ value: 2, unit: 'ft', quote: '2 ft' });
    expect(readTypedSize('600 mm')).toEqual({ value: 600, unit: 'mm', quote: '600 mm' });
    expect(readTypedSize('1.5 m')).toEqual({ value: 1.5, unit: 'm', quote: '1.5 m' });
    expect(readTypedSize('18 in')).toEqual({ value: 18, unit: 'in', quote: '18 in' });
  });

  it('refuses a bare number, words, zero and over-long text', () => {
    for (const t of ['2', 'bigger', '0 ft', '', 'two feet', `${'1'.repeat(41)} mm`])
      expect(readTypedSize(t)).toBeNull();
  });
});
