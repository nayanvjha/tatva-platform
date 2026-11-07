import {
  AssistantLayoutsResult,
  AssistantStep,
  AssistantToolCall,
  BriefPatch,
  DEFAULT_BRIEF_WEIGHTS,
  ToldLength,
  type AssistantBrief,
  type BriefWeights,
  type DesignScene,
  type DesignSceneAny,
  type Opening,
  type SceneObject,
  type ServicePoint,
} from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import {
  ASSISTANT_FALLBACK_REPLY,
  ASSISTANT_TOOLS,
  adaptRoom,
  applyBriefPatch,
  bedForSize,
  checkBriefConflicts,
  createBlankScene,
  emptyBrief,
  freeRuns,
  guardReply,
  measurement,
  numberGuard,
  objectFromLibrary,
  phraseGuard,
  proposeLayouts,
  readLengthArg,
  runTool,
  upgradeScene,
  weightsScore,
  type ToolContext,
} from './index';

// TB-9 (D-TB-72 to D-TB-77): brief, conflicts, weights, tools and reply guards.

const tape = (mm: number) => measurement(mm, 'tape', { onSite: true });

const door: Opening = {
  id: 'door-1',
  kind: 'door',
  wall: 'south',
  offset_mm: 2_300,
  width: tape(900),
  height_mm: 2_100,
  sill_mm: 0,
  swing: 'in_right',
};
const windowOpening: Opening = {
  id: 'window-1',
  kind: 'window',
  wall: 'north',
  offset_mm: 1_000,
  width: tape(1_500),
  height_mm: 1_200,
  sill_mm: 900,
  swing: null,
};

function room(
  w: number,
  d: number,
  openings: Opening[] = [door, windowOpening],
  roomType: 'master_bedroom' | 'bedroom' | 'living' = 'master_bedroom',
): DesignScene {
  const scene = createBlankScene({
    name: 'Room',
    roomType,
    width: tape(w),
    depth: tape(d),
    ceilingHeight: tape(2_900),
  });
  return { ...scene, room: { ...scene.room, openings } };
}

const withObjects = <S extends DesignSceneAny>(scene: S, ...objects: SceneObject[]) =>
  ({ ...scene, objects }) as S;

const brief = (over: Partial<AssistantBrief> = {}): AssistantBrief => ({
  ...emptyBrief(),
  ...over,
});
const wants = (w: Partial<AssistantBrief['wants']>) => ({ ...emptyBrief().wants, ...w });
const only = (k: keyof BriefWeights, v = 3): BriefWeights => ({
  storage: 0,
  seating: 0,
  circulation: 0,
  light: 0,
  privacy: 0,
  work: 0,
  [k]: v,
});

function deepFreeze<T>(o: T): T {
  if (o && typeof o === 'object') {
    Object.freeze(o);
    for (const v of Object.values(o)) deepFreeze(v);
  }
  return o;
}

describe('brief patches and told lengths (D-TB-73)', () => {
  it('merges wants and weights key by key and returns a new brief', () => {
    const before = brief();
    const { brief: after } = applyBriefPatch(
      before,
      { room_use: 'bedroom', wants: { desk: true }, weights: { storage: 3 } },
      'a bedroom with a desk',
    );
    expect(after.room_use).toBe('bedroom');
    expect(after.wants).toEqual({ ...before.wants, desk: true });
    expect(after.weights).toEqual({ ...DEFAULT_BRIEF_WEIGHTS, storage: 3 });
    expect(before.wants.desk).toBe(false);
    expect(before.weights.storage).toBe(1);
  });

  it('stores a length from the member text as typed by the member and estimated, never tape', () => {
    const text = 'The wall by the window is 3.2 m and the room is 10 feet 6 inches deep';
    const {
      brief: b,
      told,
      refused,
    } = applyBriefPatch(
      brief(),
      {
        told: [
          { about: 'wall_north', length: { quote: '3.2 m', from: 'member' } },
          { about: 'room_depth', length: { quote: '10 feet 6 inches', from: 'member' } },
        ],
      },
      text,
    );
    expect(refused).toEqual([]);
    expect(told.map((t) => t.measurement.value_mm)).toEqual([3_200, 3_200]);
    for (const t of b.told_lengths) {
      expect(t.measurement.source).toBe('typed_by_user');
      expect(t.measurement.state).toBe('estimated');
      expect(t.measurement.source).not.toBe('tape');
      expect(ToldLength.safeParse(t).success).toBe(true);
    }
  });

  it('refuses a quote the member did not type, a bare number and two lengths at once', () => {
    const text = 'it is 12 and maybe 3 m by 4 m';
    expect(readLengthArg({ quote: '3.6 m', from: 'member' }, text)).toMatchObject({
      ok: false,
      reason: 'not_member_words',
    });
    expect(readLengthArg({ quote: '12', from: 'member' }, text)).toMatchObject({
      ok: false,
      reason: 'no_length',
    });
    expect(readLengthArg({ quote: '3 m by 4 m', from: 'member' }, text)).toMatchObject({
      ok: false,
      reason: 'ambiguous',
    });
    const { brief: b, refused } = applyBriefPatch(
      brief(),
      { told: [{ about: 'room_width', length: { quote: '3.6 m', from: 'member' } }] },
      text,
    );
    expect(b.told_lengths).toEqual([]);
    expect(refused).toEqual([{ quote: '3.6 m', reason: 'not_member_words' }]);
  });

  it('a later length about the same thing replaces the earlier one', () => {
    const one = applyBriefPatch(
      brief(),
      { told: [{ about: 'room_width', length: { quote: '3 m', from: 'member' } }] },
      'width 3 m',
    ).brief;
    const two = applyBriefPatch(
      one,
      { told: [{ about: 'room_width', length: { quote: '310 cm', from: 'member' } }] },
      'sorry, 310 cm',
    ).brief;
    expect(two.told_lengths.map((t) => t.measurement.value_mm)).toEqual([3_100]);
  });
});

describe('conflicts before any layout (D-TB-77)', () => {
  it('bed plus side strips wider than the room (BED-01), with the numbers', () => {
    const small = room(2_400, 3_000);
    const [c, ...rest] = checkBriefConflicts(brief({ wants: wants({ bed_size: 'king' }) }), small);
    expect(rest).toEqual([]);
    expect(c).toMatchObject({ kind: 'bed_too_wide', rule_id: 'BED-01' });
    const values = c!.numbers.map((n) => n.value);
    expect(values).toEqual(expect.arrayContaining([1_920, 600, 3_120, 2_400, 3_000]));
    expect(
      checkBriefConflicts(brief({ wants: wants({ bed_size: 'queen' }) }), room(3_600, 4_200)),
    ).toEqual([]);
  });

  it('maps bed words to library beds', () => {
    expect(bedForSize('single')?.item.width_mm).toBe(1_000);
    expect(bedForSize('queen')?.item.width_mm).toBe(1_620);
    expect(bedForSize('king')?.item.width_mm).toBe(1_920);
    // No library bed in the double band: the narrowest one above it, marked as not in band.
    expect(bedForSize('double')).toMatchObject({ in_band: false });
  });

  it('desk plus wardrobe longer than the clear wall runs (GEO-01)', () => {
    const tight = room(2_400, 2_400, [
      { ...door, offset_mm: 750 },
      { ...windowOpening, offset_mm: 800, width: tape(800) },
      { ...windowOpening, id: 'window-2', wall: 'east', offset_mm: 600, width: tape(1_200) },
      { ...windowOpening, id: 'window-3', wall: 'west', offset_mm: 600, width: tape(1_200) },
    ]);
    expect(freeRuns(tight, 'south')).toEqual([750, 750]);
    const b = brief({ wants: wants({ desk: true, wardrobe: true }) });
    const [c] = checkBriefConflicts(b, tight);
    expect(c).toMatchObject({ kind: 'wall_run_too_short', rule_id: 'GEO-01' });
    expect(c!.numbers.map((n) => n.value)).toEqual([1_100, 1_500, 2_600, 800, 800]);
    expect(checkBriefConflicts(b, room(3_600, 4_200))).toEqual([]);
  });

  it('a must-keep piece in the door swing or doorway (OPN-01)', () => {
    const dresser = {
      ...objectFromLibrary('dresser-4-drawer', 'dresser-1', 2_750, 4_200 - 225),
      rotation_deg: 180,
    };
    const scene = withObjects(room(3_600, 4_200), dresser);
    const [c] = checkBriefConflicts(brief({ must_keep: ['dresser-1'] }), scene);
    expect(c).toMatchObject({
      kind: 'must_keep_blocks_door',
      rule_id: 'OPN-01',
      id: 'must_keep_blocks_door:dresser-1:door-1',
    });
    expect(c!.numbers.map((n) => n.value)).toEqual([900, 1_000, 450]);
    expect(checkBriefConflicts(brief(), scene)).toEqual([]);
  });

  it('a must-keep piece taller than a window sill in front of it (OPN-02)', () => {
    const wardrobe = objectFromLibrary('wardrobe-hinged-3', 'w-1', 1_750, 300);
    const scene = withObjects(room(3_600, 4_200), wardrobe);
    const [c] = checkBriefConflicts(brief({ must_keep: ['w-1'] }), scene);
    expect(c).toMatchObject({ kind: 'must_keep_blocks_window', rule_id: 'OPN-02' });
    expect(c!.numbers.map((n) => n.value)).toEqual([2_100, 900]);
  });

  it('a TV with no switch board in a v2 room (SRV-01); unknown on v1', () => {
    const b = brief({ wants: wants({ tv: true }) });
    const v2 = upgradeScene(room(4_200, 5_500, [door], 'living'));
    const [c] = checkBriefConflicts(b, v2);
    expect(c).toMatchObject({ kind: 'service_missing', rule_id: 'SRV-01' });
    expect(c!.numbers).toEqual([
      { value: 0, unit: 'nos', source: 'switch boards drawn in the room' },
    ]);
    const board: ServicePoint = {
      id: 'sb-1',
      kind: 'switch_board',
      wall: 'north',
      position: tape(2_100),
      height_mm: 300,
    };
    expect(checkBriefConflicts(b, { ...v2, services: [board] })).toEqual([]);
    expect(checkBriefConflicts(b, room(4_200, 5_500, [door], 'living'))).toEqual([]);
  });

  it('is deterministic', () => {
    const b = brief({ wants: wants({ bed_size: 'king', desk: true, wardrobe: true }) });
    const s = room(2_400, 2_600);
    expect(JSON.stringify(checkBriefConflicts(b, s))).toBe(
      JSON.stringify(checkBriefConflicts(b, s)),
    );
  });
});

describe('weights in adaptRoom (D-TB-76)', () => {
  const master = room(3_600, 4_200);
  const bedroom = {
    ...room(3_000, 3_600),
    room: { ...room(3_000, 3_600).room, room_type: 'bedroom' as const },
  };

  it('without weights the ranking is exactly as before', () => {
    const plain = adaptRoom(master);
    expect(plain.map((c) => c.strategy)).toEqual(['bed_long_wall', 'storage_wall']);
    expect(JSON.stringify(adaptRoom(master, {}))).toBe(JSON.stringify(plain));
    expect(JSON.stringify(adaptRoom(master, { weights: null }))).toBe(JSON.stringify(plain));
  });

  it('weights change the ranking, and only the order', { timeout: 30_000 }, () => {
    const plain = adaptRoom(master);
    const privacy = adaptRoom(master, { weights: only('privacy') });
    expect(privacy.map((c) => c.strategy)).toEqual(['storage_wall', 'bed_long_wall']);
    expect(JSON.stringify([...privacy].sort((a, b) => a.strategy.localeCompare(b.strategy)))).toBe(
      JSON.stringify([...plain].sort((a, b) => a.strategy.localeCompare(b.strategy))),
    );
    const roomy = adaptRoom(bedroom, { weights: only('circulation') });
    expect(roomy[0]!.strategy).toBe('bed_long_wall');
    const hidden = adaptRoom(bedroom, { weights: only('privacy') });
    expect(hidden[0]!.strategy).toBe('storage_wall');
  });

  it('scores each part between 0 and 1 and weights them', () => {
    const [c] = adaptRoom(master);
    const { score, parts } = weightsScore(c!.scene, DEFAULT_BRIEF_WEIGHTS);
    for (const v of Object.values(parts)) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
    expect(score).toBeCloseTo(
      Object.values(parts).reduce((a, b) => a + b, 0),
      3,
    );
    expect(weightsScore(c!.scene, only('storage', 0)).score).toBe(0);
  });
});

describe('number guard (G2, D-TB-74)', () => {
  const allowed = [
    { value: 3_120, unit: 'mm' as const, source: 'bed width plus side strips' },
    { value: 2, unit: 'nos' as const, source: 'layouts proposed' },
    { value: 15.12, unit: 'm2' as const, source: 'quantity floor' },
  ];

  it('passes traced numbers across mm, cm, m, ft and in', () => {
    for (const reply of [
      'It needs 3,120 mm along a wall.',
      'It needs about 3.12 m.',
      'It needs about 3.1 m.',
      'That is 312 cm.',
      'That is about 10 ft 3 in.',
      `That is about 10'3".`,
      'That is 123 inches.',
      'I made 2 layouts.',
      'The floor is 15.12 m² (about 163 sq ft).',
      'Rule BED-01 asks for side space.',
      'No numbers here.',
    ]) {
      expect(numberGuard(reply, allowed), reply).toEqual({ ok: true });
    }
  });

  it('blocks untraced numbers in any unit', () => {
    for (const [reply, raw] of [
      ['It needs 3,200 mm.', '3,200 mm'],
      ['It needs 3.5 m.', '3.5 m'],
      ['It needs 11 ft.', '11 ft'],
      ['It needs 330 cm.', '330 cm'],
      ['A 48 inch bench fits.', '48 inch'],
      ['It seats 4 people.', '4'],
      ['It costs ₹45,000.', '₹45,000'],
    ] as const) {
      const r = numberGuard(reply, allowed);
      expect(r, reply).toMatchObject({ ok: false, reason: 'untraced_number' });
      expect(r.ok ? [] : r.untraced).toContain(raw);
    }
  });

  it("passes numbers from the member's own text and the brief", () => {
    const member = 'my wall is 3.2 m and we are 3 people';
    expect(numberGuard('Your 3,200 mm wall works for 3 people.', [], member)).toEqual({ ok: true });
    expect(numberGuard('Your 3,300 mm wall', [], member)).toMatchObject({ ok: false });
  });

  it('guardReply swaps a failing reply for fixed copy with no numbers', () => {
    const bad = guardReply('A 1,400 mm desk is guaranteed to fit.', allowed);
    expect(bad).toMatchObject({
      ok: false,
      reason: 'untraced_number',
      reply: ASSISTANT_FALLBACK_REPLY,
    });
    expect(numberGuard(ASSISTANT_FALLBACK_REPLY, [])).toEqual({ ok: true });
    expect(phraseGuard(ASSISTANT_FALLBACK_REPLY)).toEqual({ ok: true });
    expect(guardReply('This is the best layout.', allowed)).toMatchObject({
      ok: false,
      reason: 'blocked_phrase',
      detail: ['best'],
    });
    expect(guardReply('It needs 3,120 mm.', allowed)).toEqual({
      ok: true,
      reply: 'It needs 3,120 mm.',
    });
  });
});

describe('phrase guard (G6, D-TB-75)', () => {
  it('blocks each phrase and price wording', () => {
    for (const [reply, phrase] of [
      ['This fit is guaranteed.', 'guaranteed'],
      ['These are exact measurements.', 'exact measurement'],
      ['Accurate to the millimetre.', 'accurate to'],
      ['The layout is Vastu compliant.', 'Vastu compliant'],
      ['It is code-compliant.', 'code compliant'],
      ['Your design is approved.', 'approved'],
      ['This is the best option.', 'best'],
      ['About Rs 40,000 in all.', 'price'],
      ['Around 2 lakh.', 'price'],
      ['The cost is near 9000.', 'price'],
      ['Pay ₹500.', 'price'],
    ] as const) {
      const r = phraseGuard(reply);
      expect(r, reply).toMatchObject({ ok: false, reason: 'blocked_phrase' });
      expect(r.ok ? [] : r.phrases).toContain(phrase);
    }
  });

  it('passes plain advice', () => {
    expect(phraseGuard('The bed fits on the north wall with side space kept.')).toEqual({
      ok: true,
    });
  });
});

describe('tools facade (D-TB-72) and AC-05', () => {
  const bed = objectFromLibrary('bed-queen-panel', 'bed-1', 1_800, 1_050);
  const wardrobe = {
    ...objectFromLibrary('wardrobe-hinged-3', 'w-1', 300, 1_900),
    rotation_deg: 270,
  };
  const scene = deepFreeze(withObjects(room(3_600, 4_200), bed, wardrobe));
  const before = JSON.stringify(scene);
  const memberText = 'A master bedroom for 2, the window wall is 3.6 m, keep the wardrobe';
  const ctx: ToolContext = deepFreeze({
    scene,
    brief: brief({
      people: 2,
      must_keep: ['w-1'],
      wants: wants({ bed_size: 'queen', wardrobe: true }),
    }),
    memberText,
  });

  const calls: AssistantToolCall[] = [
    { tool: 'get_project_state' },
    {
      tool: 'update_brief',
      patch: {
        wants: { desk: true },
        told: [{ about: 'wall_north', length: { quote: '3.6 m', from: 'member' } }],
      },
    },
    { tool: 'ask_user', ask: { question: 'Where does the TV go?', suggestions: ['North wall'] } },
    { tool: 'check_conflicts' },
    { tool: 'propose_layouts' },
    { tool: 'propose_layouts', anyway: true },
    { tool: 'propose_bench_options', wall: 'east', users: 2 },
    { tool: 'validate_scene' },
    { tool: 'compute_quantities' },
  ];

  it('lists eight tools and no approve, save or move tool', () => {
    expect(ASSISTANT_TOOLS).toHaveLength(8);
    for (const t of ASSISTANT_TOOLS) expect(t).not.toMatch(/approve|save|move|resize|apply/);
  });

  it(
    'every tool parses as a typed call and returns its numbers with unit and source',
    { timeout: 30_000 },
    () => {
      for (const call of calls) {
        expect(AssistantToolCall.safeParse(call).success).toBe(true);
        const out = runTool(call, ctx);
        expect(out.status).toBe('ok');
        for (const n of out.numbers) {
          expect(typeof n.value).toBe('number');
          expect(n.source.length).toBeGreaterThan(0);
        }
      }
      const state = runTool({ tool: 'get_project_state' }, ctx);
      expect(state.numbers).toEqual(
        expect.arrayContaining([{ value: 3_600, unit: 'mm', source: 'room width' }]),
      );
    },
  );

  it(
    'AC-05: no tool and no brief patch changes any objects[].x_mm or y_mm',
    { timeout: 30_000 },
    () => {
      const xy = (s: DesignSceneAny) =>
        s.objects.map((o) => [o.id, o.x_mm, o.y_mm, o.rotation_deg]);
      const start = xy(scene);
      for (const call of calls) {
        const out = runTool(call, ctx);
        expect(JSON.stringify(scene)).toBe(before);
        expect(xy(ctx.scene!)).toEqual(start);
        if (call.tool === 'update_brief' && out.status === 'ok') {
          expect(Object.keys((out.result as { brief: object }).brief)).not.toContain('objects');
        }
      }
      // The model's answer cannot carry a coordinate or size, at any depth.
      for (const key of ['x_mm', 'y_mm', 'width_mm', 'rotation_deg']) {
        expect(
          AssistantStep.safeParse({
            reply: 'Moved.',
            intent: 'continue',
            brief_patch: { [key]: 10 },
          }).success,
        ).toBe(false);
        expect(BriefPatch.safeParse({ wants: { [key]: 10 } }).success).toBe(false);
      }
    },
  );

  it('propose_layouts refuses with open conflicts unless asked anyway, then carries them', () => {
    const tight: ToolContext = {
      scene: room(2_400, 3_000),
      brief: brief({ wants: wants({ bed_size: 'king' }) }),
      memberText: '',
    };
    const refused = proposeLayouts(tight);
    expect(refused).toMatchObject({ status: 'refused', reason: 'open_conflicts' });
    const anyway = proposeLayouts(tight, { anyway: true });
    expect(anyway.status).toBe('ok');
    if (anyway.status !== 'ok') return;
    expect(anyway.result.anyway).toBe(true);
    expect(anyway.result.conflicts.map((c) => c.kind)).toEqual(['bed_too_wide']);
    expect(AssistantLayoutsResult.safeParse(anyway.result).success).toBe(true);
    for (const c of anyway.result.candidates) expect(c.scene.schema_version).toBe(2);
  });

  it(
    'proposes with the brief weights, and the tool numbers trace a reply',
    { timeout: 30_000 },
    () => {
      const out = proposeLayouts({
        ...ctx,
        brief: { ...ctx.brief, must_keep: [], weights: only('privacy') },
      });
      expect(out.status).toBe('ok');
      if (out.status !== 'ok') return;
      expect(out.result.candidates[0]!.strategy).toBe('storage_wall');
      expect(numberGuard(`I made ${out.result.candidates.length} layouts.`, out.numbers)).toEqual({
        ok: true,
      });
      const bench = runTool({ tool: 'propose_bench_options', wall: 'east', users: 2 }, ctx);
      const b = bench.result as { options: { length_mm: number }[] };
      expect(
        numberGuard(
          `Option A is ${b.options[0]!.length_mm.toLocaleString('en-IN')} mm.`,
          bench.numbers,
        ),
      ).toEqual({ ok: true });
    },
  );

  it('asks for a room when the project has none', () => {
    const empty: ToolContext = { scene: null, brief: brief(), memberText: '' };
    for (const tool of [
      'check_conflicts',
      'propose_layouts',
      'validate_scene',
      'compute_quantities',
    ] as const) {
      expect(runTool({ tool }, empty)).toMatchObject({ status: 'needs_input', missing: ['room'] });
    }
    expect(runTool({ tool: 'get_project_state' }, empty)).toMatchObject({
      status: 'ok',
      result: { room: null },
    });
  });
});
