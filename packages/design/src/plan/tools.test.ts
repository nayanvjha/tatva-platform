import type { PlanScene, PlanToolCall, RoomType } from '@tatva/contracts';
import { PlanToolName } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { applyPlanCommand, applyPlanCommands } from './commands';
import { parsePlanEdit } from './language';
import { createBlankPlan } from './model';
import { buildProposal, grammarTurn } from './proposal';
import {
  PLAN_TOOL_COMMANDS,
  PLAN_TRUST_COMMANDS,
  planToolCommands,
  quoteStatesLength,
  roomGrounding,
  statedLengthMm,
  trustChanged,
} from './tools';

/**
 * DS-045 (D-DS-260, D-DS-262): the assistant tools on the DS-043 `apt_2bhk` and `twin_baths`
 * fixtures (copied from `apps/api/test/ai/plan-eval/plans.ts`, built with engine commands).
 */

interface R {
  name: string;
  type: RoomType;
  x: number;
  y: number;
  w: number;
  h: number;
}

function build(rooms: R[], openings: string[]): PlanScene {
  let plan = createBlankPlan('Tools test');
  for (const r of rooms)
    plan = applyPlanCommand(plan, {
      type: 'add_rect_room',
      x_mm: r.x,
      y_mm: r.y,
      w_mm: r.w,
      h_mm: r.h,
      name: r.name,
      room_type: r.type,
    });
  for (const s of openings) {
    const p = parsePlanEdit(s, plan);
    if (!p.ok) throw new Error(s);
    plan = applyPlanCommands(plan, p.commands);
  }
  return plan;
}

const apt2 = build(
  [
    { name: 'Living', type: 'living', x: 0, y: 0, w: 5_000, h: 4_500 },
    { name: 'Kitchen', type: 'kitchen', x: 5_000, y: 0, w: 4_000, h: 3_000 },
    { name: 'Dining', type: 'dining', x: 5_000, y: 3_000, w: 4_000, h: 1_500 },
    { name: 'Bedroom 1', type: 'master_bedroom', x: 0, y: 4_500, w: 4_000, h: 3_500 },
    { name: 'Passage', type: 'other', x: 4_000, y: 4_500, w: 1_500, h: 3_500 },
    { name: 'Bedroom 2', type: 'bedroom', x: 5_500, y: 4_500, w: 3_500, h: 3_500 },
    { name: 'Bathroom 1', type: 'bathroom', x: 0, y: 8_000, w: 2_500, h: 2_000 },
    { name: 'Bathroom 2', type: 'bathroom', x: 6_500, y: 8_000, w: 2_500, h: 2_000 },
  ],
  [
    'add a window to the living',
    'add a window to the kitchen',
    'add a window to bedroom 1',
    'add a window to bedroom 2',
    'add a window to bathroom 1',
    'add a door between kitchen and dining',
    'add a door between bedroom 1 and passage',
    'add a door between bedroom 2 and passage',
  ],
);

const id = (name: string) => apt2.rooms.find((r) => r.name === name)!.id;
const len = (
  value: number,
  unit: 'mm' | 'cm' | 'm' | 'ft' | 'in',
  quote: string,
  inches?: number,
) => ({
  value,
  unit,
  quote,
  ...(inches === undefined ? {} : { inches }),
});

/** One valid call per tool, with the request that states it. */
const SAMPLES: { call: PlanToolCall; said: string }[] = [
  {
    said: 'make the kitchen 300 mm wider',
    call: {
      name: 'resize_room',
      args: {
        room_id: id('Kitchen'),
        side: 'east',
        change: 'grow',
        delta: len(300, 'mm', '300 mm'),
      },
    },
  },
  {
    said: 'make the kitchen 4.5 m wide',
    call: {
      name: 'resize_room_to',
      args: { room_id: id('Kitchen'), side: 'east', size: len(4.5, 'm', '4.5 m') },
    },
  },
  {
    said: 'make the living room 10 percent bigger',
    call: {
      name: 'resize_room_by_percent',
      args: { room_id: id('Living'), percent: 10, change: 'grow', quote: '10 percent' },
    },
  },
  {
    said: 'swap bedroom 1 and bedroom 2',
    call: { name: 'swap_rooms', args: { a: id('Bedroom 1'), b: id('Bedroom 2') } },
  },
  {
    said: 'rename bedroom 2 to guest room',
    call: { name: 'rename_room', args: { room_id: id('Bedroom 2'), name: 'Guest Room' } },
  },
  {
    said: 'make bedroom 2 a study',
    call: {
      name: 'set_room_type',
      args: { room_id: id('Bedroom 2'), room_type: 'study', name: 'Study' },
    },
  },
  {
    said: 'add a window to the dining',
    call: { name: 'add_window', args: { room_id: id('Dining'), wall_hint: 'outer' } },
  },
  {
    said: 'add a door between living and passage',
    call: { name: 'add_door_between', args: { a: id('Living'), b: id('Passage') } },
  },
  {
    said: 'remove the windows in bathroom 1',
    call: { name: 'remove_openings', args: { room_id: id('Bathroom 1'), kind: 'window' } },
  },
  {
    said: 'wall height 10 ft',
    call: { name: 'set_wall_height', args: { height: len(10, 'ft', '10 ft') } },
  },
  {
    said: 'use marble floors',
    call: { name: 'set_finish', args: { surface: 'floor', material_id: 'marble-white' } },
  },
  {
    said: 'entrance faces east',
    call: { name: 'set_facing', args: { facing: 'east', quote: 'faces east' } },
  },
];

const COORD = /^(?:x|y|z|[a-z_]*_mm|rotation(?:_deg)?|position|coordinates?)$/;

describe('plan assistant tools (DS-045)', () => {
  it('covers every tool once, and each maps only to its listed existing command types', () => {
    expect(SAMPLES.map((s) => s.call.name).sort()).toEqual([...PlanToolName.options].sort());
    for (const { call, said } of SAMPLES) {
      const r = planToolCommands(call, apt2, said);
      expect(r.ok, call.name).toBe(true);
      if (!r.ok) continue;
      for (const c of r.commands) {
        expect(PLAN_TOOL_COMMANDS[call.name], call.name).toContain(c.type);
        expect(PLAN_TRUST_COMMANDS).not.toContain(c.type);
      }
      // The commands apply on the plan (they are real engine commands).
      expect(() => applyPlanCommands(apt2, r.commands), call.name).not.toThrow();
    }
  });

  it('no tool argument is a coordinate key', () => {
    for (const { call } of SAMPLES) {
      const keys = JSON.stringify(call.args).match(/"([a-z_]+)":/g) ?? [];
      expect(
        keys.filter((k) => COORD.test(k.slice(1, -2))),
        call.name,
      ).toEqual([]);
    }
  });

  it('no tool changes a trust field or sets a source other than user (enumerated)', () => {
    for (const { call, said } of SAMPLES) {
      const r = planToolCommands(call, apt2, said);
      if (!r.ok) throw new Error(call.name);
      for (const c of r.commands) {
        if ('source' in c) expect(c.source, call.name).toBe('user');
        expect(c.type).not.toMatch(/review|verif|approv|confirm|calibrat|underlay|plot/);
      }
      const after = applyPlanCommands(apt2, r.commands);
      expect(trustChanged(apt2, after), call.name).toBe(false);
      expect(after.reviews).toEqual(apt2.reviews);
      for (const w of after.walls)
        expect(['calibrated', 'sensor', 'site_verified']).not.toContain(w.length.source);
    }
  });

  it('maps the canonical examples to the expected commands', () => {
    const r = (i: number) => planToolCommands(SAMPLES[i]!.call, apt2, SAMPLES[i]!.said);
    expect(r(0)).toMatchObject({
      ok: true,
      commands: [{ type: 'move_room_side', id: id('Kitchen'), side: 'east', delta_mm: 300 }],
    });
    // 4.5 m less the kitchen's 4,000 mm centre-line width.
    expect(r(1)).toMatchObject({ ok: true, commands: [{ delta_mm: 500 }] });
    // 10 percent of the living's 5,000 mm width, rounded to 50 mm.
    expect(r(2)).toMatchObject({ ok: true, commands: [{ side: 'east', delta_mm: 500 }] });
    expect(r(9)).toMatchObject({
      ok: true,
      commands: [{ type: 'set_wall_height', value_mm: 3048, source: 'user' }],
    });
  });

  it('converts units in code (feet and inches, cm, Devanagari digits)', () => {
    expect(statedLengthMm(len(1, 'ft', '1 ft 6 in', 6))).toBe(457);
    expect(statedLengthMm(len(30, 'cm', '30 cm'))).toBe(300);
    expect(quoteStatesLength('दीवार की ऊँचाई १० फ़ुट करो', len(10, 'ft', '१० फ़ुट'))).toBe(true);
    expect(quoteStatesLength('make it 1 ft 6 in wider', len(1, 'ft', '1 ft 6 in', 6))).toBe(true);
    // Part of a longer length: "6 in" out of "3 ft 6 in", or "3 ft" without its inches.
    expect(quoteStatesLength('make bedroom 1 3 ft 6 in deeper', len(6, 'in', '6 in'))).toBe(false);
    expect(quoteStatesLength('make bedroom 1 3 ft 6 in deeper', len(3, 'ft', '3 ft'))).toBe(false);
    expect(quoteStatesLength('make bedroom 2 6 in wider', len(6, 'in', '6 in'))).toBe(true);
  });

  it('refuses by kind', () => {
    const say = 'make the kitchen 300 mm wider';
    const resize = (args: Partial<Extract<PlanToolCall, { name: 'resize_room' }>['args']>) =>
      planToolCommands(
        {
          name: 'resize_room',
          args: {
            room_id: id('Kitchen'),
            side: 'east',
            change: 'grow',
            delta: len(300, 'mm', '300 mm'),
            ...args,
          },
        },
        apt2,
        say,
      );
    expect(resize({ room_id: 'room99' })).toMatchObject({ ok: false, reason_kind: 'unknown_room' });
    expect(resize({ delta: len(900, 'mm', '900 mm') })).toMatchObject({
      ok: false,
      reason_kind: 'invented_number',
    });
    expect(resize({ delta: len(900, 'mm', '300 mm') })).toMatchObject({
      ok: false,
      reason_kind: 'invented_number',
    });
    expect(resize({ delta: len(300, 'ft', '300 mm') })).toMatchObject({
      ok: false,
      reason_kind: 'invented_number',
    });
    expect(
      planToolCommands(
        { name: 'set_finish', args: { surface: 'floor', material_id: 'gold-leaf' } },
        apt2,
        'use gold floors',
      ),
    ).toMatchObject({ ok: false, reason_kind: 'unsupported' });
    expect(
      planToolCommands(
        { name: 'set_finish', args: { surface: 'wall', material_id: 'marble-white' } },
        apt2,
        'marble walls',
      ),
    ).toMatchObject({ ok: false, reason_kind: 'unsupported' });
    expect(
      planToolCommands(
        { name: 'set_facing', args: { facing: 'north', quote: 'rename' } },
        apt2,
        'rename bedroom 2 to guest room',
      ),
    ).toMatchObject({ ok: false, reason_kind: 'invented_number' });
    expect(
      planToolCommands(
        { name: 'add_door_between', args: { a: id('Kitchen'), b: id('Bathroom 1') } },
        apt2,
        'add a door between kitchen and bathroom 1',
      ),
    ).toMatchObject({ ok: false, reason_kind: 'would_break_check' });
    expect(
      planToolCommands(
        { name: 'swap_rooms', args: { a: id('Kitchen'), b: id('Kitchen') } },
        apt2,
        'swap kitchen and kitchen',
      ),
    ).toMatchObject({ ok: false, reason_kind: 'unsupported' });
  });

  it('places a window on the hinted side only', () => {
    const r = planToolCommands(
      { name: 'add_window', args: { room_id: id('Dining'), wall_hint: 'west' } },
      apt2,
      'add a window to the dining on the west',
    );
    // The dining's west side is shared with the living: no outside wall there.
    expect(r).toMatchObject({ ok: false, reason_kind: 'would_break_check' });
    const east = planToolCommands(
      { name: 'add_window', args: { room_id: id('Dining'), wall_hint: 'east' } },
      apt2,
      'add a window to the dining on the east',
    );
    expect(east.ok).toBe(true);
  });

  it('grounds rooms in the person’s words or the selection', () => {
    expect(roomGrounding(apt2, id('Kitchen'), 'make the kitchen wider')).toBe('named');
    expect(roomGrounding(apt2, id('Living'), 'make the hall wider')).toBe('type');
    expect(roomGrounding(apt2, id('Bedroom 2'), 'swap bedroom 2 and study')).toBe('named');
    expect(roomGrounding(apt2, id('Bathroom 1'), 'add a window to the bathroom')).toBe(
      'type_ambiguous',
    );
    expect(roomGrounding(apt2, id('Dining'), 'make it bigger', [id('Dining')])).toBe('selected');
    expect(roomGrounding(apt2, id('Dining'), 'make it bigger')).toBe('none');
    expect(roomGrounding(apt2, id('Kitchen'), 'रसोई को बड़ा करो')).toBe('named');
    expect(roomGrounding(apt2, id('Passage'), 'rename bedroom 2')).toBe('none');
  });
});

describe('proposal and the fixed reader in the turn shape (DS-045)', () => {
  it('previews areas, checks and touched rooms without changing the plan', () => {
    const r = planToolCommands(SAMPLES[0]!.call, apt2, SAMPLES[0]!.said);
    if (!r.ok) throw new Error('resize');
    const b = buildProposal(apt2, r.commands, r.summary);
    expect(b.ok).toBe(true);
    if (!b.ok) return;
    expect(b.proposal.area_changes.find((a) => a.room_id === id('Kitchen'))).toMatchObject({
      before_m2: 12,
      after_m2: 12.9,
    });
    expect(b.proposal.room_ids).toContain(id('Kitchen'));
    expect(b.proposal.lines.join(' ')).toMatch(/Kitchen: 12 to 12.9 m²/);
    expect(apt2.rooms.find((x) => x.id === id('Kitchen'))).toBeTruthy();
  });

  it('blocks Apply with the reason when a change adds an error-severity check', () => {
    // A second window on top of the kitchen's window: PL-GEO-03 (two openings overlap), an error.
    const win = apt2.openings.find((o) => o.kind === 'window')!;
    const { id: _id, provenance: _p, ...rest } = win;
    const b = buildProposal(apt2, [{ type: 'add_opening', opening: rest }], 'another window');
    expect(b.ok).toBe(true);
    if (!b.ok) return;
    expect(b.proposal.findings_added.some((f) => f.severity === 'error')).toBe(true);
    expect(b.proposal.apply_blocked).toMatch(/^This change would add a problem/);
    expect(b.proposal.apply_blocked).toMatch(/overlap/);
  });

  it('refuses a trust change as a proposal', () => {
    const b = buildProposal(
      apt2,
      [{ type: 'set_wall_source', ids: [apt2.walls[0]!.id], source: 'calibrated' }],
      'x',
    );
    expect(b).toMatchObject({ ok: false, kind: 'trust_field' });
  });

  it('lets an edit lower a source but never raise one', () => {
    const estimated = applyPlanCommand(apt2, {
      type: 'set_wall_source',
      ids: apt2.walls.map((w) => w.id),
      source: 'ai_estimate',
    });
    // Moving a generated (AI estimate) wall makes it the person's: not a trust change.
    const r = planToolCommands(SAMPLES[0]!.call, estimated, SAMPLES[0]!.said);
    if (!r.ok) throw new Error('resize');
    expect(buildProposal(estimated, r.commands, r.summary).ok).toBe(true);
    const verified = {
      ...apt2,
      walls: apt2.walls.map((w) => ({
        ...w,
        length: { ...w.length, source: 'site_verified' as const },
      })),
    };
    expect(trustChanged(apt2, verified)).toBe(true);
    expect(trustChanged(verified, apt2)).toBe(false);
  });

  it('answers in the turn shape from the fixed reader, with examples when it cannot read', () => {
    const t = grammarTurn('make the kitchen 300 mm wider', apt2);
    expect(t.reader).toBe('grammar');
    expect(t.proposal?.commands).toEqual([
      { type: 'move_room_side', id: id('Kitchen'), side: 'east', delta_mm: 300 },
    ]);
    const no = grammarTurn('paint it like a sunset', apt2);
    expect(no.proposal).toBeNull();
    expect(no.examples?.length).toBeGreaterThan(5);
    const sel = grammarTurn('make it 300 mm wider', apt2, [id('Dining')]);
    expect(sel.proposal?.commands[0]).toMatchObject({ id: id('Dining') });
  });
});
