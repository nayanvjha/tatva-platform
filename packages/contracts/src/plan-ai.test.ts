import { describe, expect, it } from 'vitest';
import {
  AdminAiSettings,
  AiCapabilitiesSetting,
  AiCapability,
  AiCapabilityLive,
  PlanAiCapability,
  PlanAiStatus,
  PlanBriefDraft,
  PlanBriefDraftOutput,
  PlanBriefReadRequest,
  PlanBriefReadResult,
  PlanEditStep,
  PlanEditStepOutput,
  PlanExplanationOutput,
  PlanExplanation,
  PlanExplainRequest,
  PlanExplainResult,
  PlanRuleId,
  PLAN_ADVICE_PHRASES,
  PLAN_SOURCE_WORDS_PATTERN,
  PLAN_EDIT_STEP_P2_JSON_SCHEMA,
  PlanAssistantTurnRequest,
  PlanAssistantTurnResult,
  PlanAssistantBlockKind,
  PlanAssistantProposal,
  PlanProposalBlockedReason,
  PlanToolCall,
  PlanToolName,
  IMPROVE_VASTU_CHOICES_MAX,
  RegeneratePreference,
} from './index';
import { z } from './zod';

/** DS-042 (D-DS-200, D-DS-201): the Studio capabilities and their placeholder shapes. */

const emptyDraft = {
  home: null,
  bedrooms: null,
  bathrooms: null,
  kitchen: null,
  extras: [],
  priorities: [],
  vastu: null,
  told: { plot: null, facing: null, budget: null },
  questions: [],
  flags: { injection_suspected: false },
};

describe('Studio Tatva AI capabilities (DS-042)', () => {
  it('adds the four Studio values to AiCapability and leaves AiCapabilityLive unchanged', () => {
    for (const c of PlanAiCapability.options) expect(AiCapability.options).toContain(c);
    // ARD 03A adds the six engine steps (0066); SI-008 adds spatial_explain (0070); G-11 adds the
    // four image capabilities and G-18's image_to_video (0074); AI3-09 adds furniture_spec (0106);
    // AHS-P02.7 adds part_model (0130).
    expect(AiCapability.options).toHaveLength(26);
    expect(AiCapabilityLive.options).toEqual([
      'room_analysis',
      'room_redesign',
      'design_brief',
      'moodboard',
    ]);
  });

  it('accepts a stored ai.capabilities value without the new keys (missing reads as off)', () => {
    const stored = {
      room_analysis: false,
      design_brief: false,
      room_redesign: false,
      moodboard: false,
      design_assistant: false,
    };
    const parsed = AiCapabilitiesSetting.parse(stored);
    expect(parsed.plan_brief).toBeUndefined();
    expect(AiCapabilitiesSetting.parse({ ...stored, plan_render: false }).plan_render).toBe(false);
    expect(AiCapabilitiesSetting.safeParse({ ...stored, plan_unknown: false }).success).toBe(false);
  });

  it('lets staff pause every capability', () => {
    expect(AdminAiSettings.safeParse({ paused_capabilities: AiCapability.options }).success).toBe(
      true,
    );
  });

  it('keeps the output shapes strict and free of coordinate keys', () => {
    expect(PlanBriefDraftOutput.safeParse(emptyDraft).success).toBe(true);
    expect(PlanBriefDraftOutput.safeParse({ ...emptyDraft, plot_width_mm: 9000 }).success).toBe(
      false,
    );
    expect(
      PlanBriefDraftOutput.safeParse({ ...emptyDraft, told: { plot: null, facing: null } }).success,
    ).toBe(false);
    const step = { reply: 'Noted.', tools: [], flags: { injection_suspected: false } };
    expect(PlanEditStepOutput.safeParse(step).success).toBe(true);
    expect(
      PlanEditStepOutput.safeParse({
        ...step,
        tools: [{ name: 'move_wall', args: { wall_id: 'w1', x: 1.5 } }],
      }).success,
    ).toBe(false);
    expect(
      PlanExplanationOutput.safeParse({
        explanations: [{ rule_id: 'room.min_area', text: 'This room is small for a bedroom.' }],
        flags: { injection_suspected: false },
      }).success,
    ).toBe(true);
    for (const schema of [PlanBriefDraftOutput, PlanEditStepOutput, PlanExplanationOutput]) {
      const keys = JSON.stringify(z.toJSONSchema(schema));
      expect(keys).not.toMatch(/"(?:x|y|z|[a-z_]*_mm|rotation(?:_deg)?|position)"/);
    }
  });

  it('describes every Studio capability in PlanAiStatus', () => {
    const off = { enabled: false, reason: 'capability_off' as const };
    expect(
      PlanAiStatus.parse({
        capabilities: { plan_brief: off, plan_edit: off, plan_explain: off, plan_render: off },
      }),
    ).toBeTruthy();
    expect(
      PlanAiStatus.safeParse({ capabilities: { plan_brief: off, plan_edit: off } }).success,
    ).toBe(false);
  });
});

/** DS-044 (D-DS-230, D-DS-233): the brief draft with per-field quotes and the read result. */
const none = { value: null, quote: null };
const draft = {
  home: none,
  plot: null,
  facing: none,
  bedrooms: none,
  bathrooms: none,
  kitchen: none,
  extras: [],
  priorities: [],
  vastu: none,
  budget: none,
  questions: [],
  language: 'en',
  flags: { injection_suspected: false },
};

describe('PlanBriefDraft (DS-044)', () => {
  it('parses an empty draft and a quoted one', () => {
    expect(PlanBriefDraft.safeParse(draft).success).toBe(true);
    const filled = {
      ...draft,
      plot: { width: 30, depth: 40, unit: 'ft', quote: '30 by 40 feet' },
      facing: { value: 'east', quote: 'east facing' },
      bedrooms: { value: 3, quote: '3BHK' },
      extras: [{ value: 'pooja', quote: 'pooja room' }],
      questions: [{ field: 'budget', text: 'Which budget band suits you?' }],
    };
    expect(PlanBriefDraft.safeParse(filled).success).toBe(true);
  });

  it('refuses a coordinate or millimetre key, an unknown unit and a long quote', () => {
    expect(PlanBriefDraft.safeParse({ ...draft, plot_width_mm: 9000 }).success).toBe(false);
    expect(
      PlanBriefDraft.safeParse({
        ...draft,
        plot: { width: 30, depth: 40, unit: 'gaj', quote: '30 by 40' },
      }).success,
    ).toBe(false);
    expect(
      PlanBriefDraft.safeParse({ ...draft, home: { value: 'apartment', quote: 'x'.repeat(121) } })
        .success,
    ).toBe(false);
    expect(
      PlanBriefDraft.safeParse({ ...draft, facing: { value: 'east', quote: null, x: 1 } }).success,
    ).toBe(false);
  });

  it('caps questions at five and their text at 140 characters', () => {
    const q = { field: 'plot', text: 'How big is the plot?' };
    expect(PlanBriefDraft.safeParse({ ...draft, questions: Array(6).fill(q) }).success).toBe(false);
    expect(
      PlanBriefDraft.safeParse({ ...draft, questions: [{ ...q, text: 'x'.repeat(141) }] }).success,
    ).toBe(false);
  });

  it('reads the request text 1 to 2,000 characters after trim', () => {
    expect(PlanBriefReadRequest.safeParse({ text: '  3BHK  ' }).data).toEqual({ text: '3BHK' });
    expect(PlanBriefReadRequest.safeParse({ text: '   ' }).success).toBe(false);
    expect(PlanBriefReadRequest.safeParse({ text: 'x'.repeat(2_001) }).success).toBe(false);
  });

  it('a read result holds a brief and no plan', () => {
    const brief = {
      home: 'apartment',
      plot_width_mm: 9000,
      plot_depth_mm: 12000,
      facing: null,
      bedrooms: 3,
      bathrooms: 2,
      kitchen: 'closed',
      extras: [],
      priorities: [],
      vastu: false,
      budget: 'unknown',
    };
    const result = {
      reader: 'grammar',
      brief,
      from_words: { bedrooms: '3BHK' },
      needs: ['plot', 'facing'],
      questions: [],
      language: 'en',
      fallback_reason: 'ai_off',
    };
    expect(PlanBriefReadResult.safeParse(result).success).toBe(true);
    expect(PlanBriefReadResult.safeParse({ ...result, scene: {} }).success).toBe(false);
  });
});

/** DS-045 (D-DS-260, D-DS-261, D-DS-263): the edit section. */
describe('plan assistant shapes (DS-045)', () => {
  const COORD = /^(?:x|y|z|[a-z_]*_mm|rotation(?:_deg)?|position|coordinates?)$/;
  const keysOf = (schema: unknown): string[] => {
    const out: string[] = [];
    const walk = (v: unknown) => {
      if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === 'object') {
        const o = v as Record<string, unknown>;
        if (o.properties && typeof o.properties === 'object')
          out.push(...Object.keys(o.properties));
        Object.values(o).forEach(walk);
      }
    };
    walk(schema);
    return out;
  };

  it('has a closed tool list with no coordinate key in any argument shape', () => {
    // BF-070: add_lock, remove_lock; BF-032: set_requirement; BF-051: regenerate; BF-071: eight
    // room tools.
    expect(PlanToolName.options).toHaveLength(34);
    // BF-032 (D-BF-0324): `set_requirement` carries the person's plot size (`width_mm`,
    // `depth_mm`) and no position; it is checked on its own below and never offered to a model.
    const geometry = PlanToolCall.options.filter((o) => o.shape.name.value !== 'set_requirement');
    const keys = keysOf(geometry.map((o) => z.toJSONSchema(o)));
    expect(keys.length).toBeGreaterThan(10);
    expect(keys.filter((k) => COORD.test(k))).toEqual([]);
    const setReq = PlanToolCall.options.find((o) => o.shape.name.value === 'set_requirement')!;
    expect(keysOf(z.toJSONSchema(setReq)).filter((k) => COORD.test(k))).toEqual([
      'width_mm',
      'depth_mm',
    ]);
    expect(JSON.stringify(PLAN_EDIT_STEP_P2_JSON_SCHEMA)).not.toContain('set_requirement');
  });

  describe('BF-071 room tools', () => {
    const call = (name: string, args: unknown) => PlanToolCall.safeParse({ name, args });
    const len = (value: number, quote: string) => ({ value, unit: 'ft', quote });
    const good: [string, Record<string, unknown>][] = [
      ['add_room', { type: 'study', near: { type: 'living' } }],
      [
        'add_room',
        {
          type: 'study',
          size: { width: len(10, '10 ft'), depth: len(9, '9 ft') },
          near: 'ne',
          level: 'level1',
        },
      ],
      ['add_room', { type: 'pooja', near: 'centre' }],
      ['remove_room', { room: { name: 'Store' } }],
      ['remove_room', { room: { id: 'room4' }, merge_into: { type: 'kitchen' } }],
      ['move_room', { room: { type: 'pooja' }, to: 'ne' }],
      ['move_room', { room: { selected: true }, to: { next_to: { type: 'kitchen' } } }],
      ['move_room', { room: { type: 'study' }, to: { towards: 'back' } }],
      ['move_room', { room: { type: 'study' }, to: { towards: 'north' } }],
      [
        'resize_room_by',
        { room: { type: 'living' }, side: 'both', change: 'grow', by: len(2, '2 ft') },
      ],
      [
        'resize_room_by',
        { room: { name: 'Bedroom 2' }, side: 'east', change: 'shrink', by: len(1, '1 ft') },
      ],
      ['add_bathroom_to', { room: { name: 'Bedroom 2' } }],
      ['set_kitchen_open', { open: true, quote: 'open the kitchen to the dining' }],
      ['add_parking', { cars: 2, quote: 'parking for 2 cars' }],
      ['set_room_finish', { room: { selected: true }, surface: 'floor', material_id: 'vitrified' }],
    ];

    it('each tool parses', () => {
      for (const [name, args] of good) expect(call(name, args).success, name).toBe(true);
    });

    it('refuses coordinates and unknown keys in every new tool', () => {
      for (const [name, args] of good) {
        for (const key of ['x_mm', 'position', 'x', 'anchor', 'polygon'])
          expect(call(name, { ...args, [key]: 1 }).success, `${name}.${key}`).toBe(false);
      }
      // A coordinate where a reference or a zone goes.
      expect(call('add_room', { type: 'study', near: { x_mm: 100, y_mm: 200 } }).success).toBe(
        false,
      );
      expect(call('move_room', { room: { type: 'pooja' }, to: { x: 1, y: 2 } }).success).toBe(
        false,
      );
      expect(
        call('move_room', { room: { type: 'pooja' }, to: { towards: 'north', by_mm: 300 } })
          .success,
      ).toBe(false);
      expect(
        call('add_room', {
          type: 'study',
          near: 'ne',
          size: { width: len(10, '10 ft'), depth: len(9, '9 ft'), x_mm: 0 },
        }).success,
      ).toBe(false);
    });

    it('refuses unquoted lengths, a third car and closed-list misses', () => {
      expect(
        call('resize_room_by', {
          room: { type: 'living' },
          side: 'east',
          change: 'grow',
          by: { value: 2, unit: 'ft' },
        }).success,
      ).toBe(false);
      expect(call('add_parking', { cars: 3, quote: '3 cars' }).success).toBe(false);
      expect(call('add_parking', { cars: 1 }).success).toBe(false);
      expect(call('set_kitchen_open', { open: true }).success).toBe(false);
      expect(call('add_room', { type: 'study', near: 'north-east' }).success).toBe(false);
      expect(call('move_room', { room: { type: 'pooja' }, to: { towards: 'up' } }).success).toBe(
        false,
      );
      expect(
        call('set_room_finish', { room: { type: 'living' }, surface: 'ceiling', material_id: 'x' })
          .success,
      ).toBe(false);
      expect(
        call('set_room_finish', {
          room: { type: 'living' },
          surface: 'floor',
          material_id: 'Bad Id',
        }).success,
      ).toBe(false);
      expect(call('remove_room', { room: { name: 'x'.repeat(41) } }).success).toBe(false);
      expect(call('set_kitchen_open', { open: false, quote: 'q'.repeat(121) }).success).toBe(false);
    });

    it('are not offered to a model yet and add the lock and no_space kinds', () => {
      const schema = JSON.stringify(PLAN_EDIT_STEP_P2_JSON_SCHEMA);
      for (const [name] of good) expect(schema).not.toContain(`"${name}"`);
      expect(PlanAssistantBlockKind.options).toContain('lock');
      expect(PlanAssistantBlockKind.options).toContain('no_space');
    });

    it('proposals carry trade-offs, locks checked and a blocked reason code', () => {
      const base = {
        summary: 'Added a study next to the living room, 10 ft x 9 ft.',
        commands: [{ type: 'add_rect_room' }],
        lines: [],
        area_changes: [],
        findings_added: [],
        findings_removed: [],
        room_ids: [],
      };
      expect(PlanAssistantProposal.safeParse(base).success).toBe(true);
      const full = {
        ...base,
        tradeoffs: ['Bedroom 2 becomes 1 ft narrower.'],
        locks_checked: ['Keep the Pooja room'],
        blocked_reason: 'measured_length',
        apply_blocked: 'This would change the 30 ft wall length you gave. Confirm to go ahead.',
        measured_lengths: [{ wall_id: 'w1', source: 'user', before_mm: 9144, after_mm: 9754 }],
      };
      expect(PlanAssistantProposal.safeParse(full).success).toBe(true);
      expect(PlanAssistantProposal.safeParse({ ...full, blocked_reason: 'other' }).success).toBe(
        false,
      );
      expect(PlanProposalBlockedReason.options).toEqual([
        'lock',
        'new_important_issue',
        'measured_length',
      ]);
    });
  });

  it('BF-051: regenerate takes lock ids, a closed preference list and a bounded variation', () => {
    const call = (args: unknown) => PlanToolCall.safeParse({ name: 'regenerate', args });
    expect(call({ keep: [], prefer: [] }).success).toBe(true);
    expect(
      call({
        keep: ['lock-1'],
        prefer: ['bigger_living', 'lower_cost', 'vastu'],
        variation: 3,
        quote: 'keep the pooja room and show me others',
      }).success,
    ).toBe(true);
    // Closed list, at most three, each once.
    expect(call({ keep: [], prefer: ['cheapest'] }).success).toBe(false);
    expect(
      call({ keep: [], prefer: ['bigger_living', 'more_light', 'vastu', 'more_storage'] }).success,
    ).toBe(false);
    expect(call({ keep: [], prefer: ['vastu', 'vastu'] }).success).toBe(false);
    // Variation: an integer 1 to 50.
    for (const v of [0, 51, 2.5, -1, '3'])
      expect(call({ keep: [], prefer: [], variation: v }).success).toBe(false);
    expect(call({ keep: [], prefer: [], variation: 50 }).success).toBe(true);
    // At most 20 lock ids, each a plan id; no extra keys.
    expect(
      call({ keep: Array.from({ length: 21 }, (_, i) => `lock-${i}`), prefer: [] }).success,
    ).toBe(false);
    expect(call({ keep: ['bad id!'], prefer: [] }).success).toBe(false);
    expect(call({ keep: [], prefer: [], seed: 7 }).success).toBe(false);
    expect(call({ keep: [], prefer: [], quote: '' }).success).toBe(false);
    expect(RegeneratePreference.options).toEqual([
      'bigger_living',
      'more_storage',
      'bedroom_privacy',
      'lower_cost',
      'more_light',
      'vastu',
    ]);
    expect(JSON.stringify(PLAN_EDIT_STEP_P2_JSON_SCHEMA)).not.toContain('regenerate');
  });

  it('BF-194: improve_vastu takes a scope, optional lock ids, a quote and a bounded choice', () => {
    const call = (args: unknown) => PlanToolCall.safeParse({ name: 'improve_vastu', args });
    const quote = 'make this more Vastu friendly';
    expect(call({ scope: 'plan', quote }).success).toBe(true);
    expect(call({ scope: { type: 'pooja' }, quote, keep: ['lock-1'], choice: 2 }).success).toBe(
      true,
    );
    expect(call({ scope: { id: 'room3' }, quote, choice: 3 }).success).toBe(true);
    // No zone, rule or move is an argument; the engine decides the move.
    expect(call({ scope: 'plan', quote, to: 'ne' }).success).toBe(false);
    expect(call({ scope: 'plan', quote, rule_id: 'VR-ROOM-05' }).success).toBe(false);
    expect(call({ scope: 'ne', quote }).success).toBe(false);
    expect(call({ scope: 'plan' }).success).toBe(false);
    expect(call({ scope: 'plan', quote, choice: 0 }).success).toBe(false);
    expect(call({ scope: 'plan', quote, choice: IMPROVE_VASTU_CHOICES_MAX + 1 }).success).toBe(
      false,
    );
    expect(call({ scope: 'plan', quote, choice: 1.5 }).success).toBe(false);
    expect(
      call({ scope: 'plan', quote, keep: Array.from({ length: 21 }, (_, i) => `lock-${i}`) })
        .success,
    ).toBe(false);
    expect(JSON.stringify(PLAN_EDIT_STEP_P2_JSON_SCHEMA)).not.toContain('improve_vastu');
  });

  it('accepts a quoted resize and refuses an unknown tool, a missing quote and extra keys', () => {
    const ok = {
      name: 'resize_room',
      args: {
        room_id: 'room4',
        side: 'east',
        change: 'grow',
        delta: { value: 1, unit: 'ft', quote: '1 ft' },
      },
    };
    expect(PlanToolCall.safeParse(ok).success).toBe(true);
    expect(PlanToolCall.safeParse({ name: 'remove_wall', args: { wall: 'w1' } }).success).toBe(
      false,
    );
    expect(
      PlanToolCall.safeParse({ ...ok, args: { ...ok.args, delta: { value: 1, unit: 'ft' } } })
        .success,
    ).toBe(false);
    expect(PlanToolCall.safeParse({ ...ok, args: { ...ok.args, x_mm: 10 } }).success).toBe(false);
  });

  it('caps a step at eight tool calls and keeps it strict', () => {
    const call = { name: 'swap_rooms', args: { a: 'room1', b: 'room2' } };
    const step = {
      reply: 'Here is the change.',
      tool_calls: [call],
      flags: { injection_suspected: false },
    };
    expect(PlanEditStep.safeParse(step).success).toBe(true);
    expect(PlanEditStep.safeParse({ ...step, tool_calls: Array(9).fill(call) }).success).toBe(
      false,
    );
    expect(PlanEditStep.safeParse({ ...step, scene: {} }).success).toBe(false);
    expect(PLAN_EDIT_STEP_P2_JSON_SCHEMA).toMatchObject({ type: 'object' });
  });

  it('bounds the turn request and keeps the result free of a saved plan', () => {
    expect(
      PlanAssistantTurnRequest.safeParse({ text: 'x', selection: [], version: 1 }).success,
    ).toBe(true);
    expect(
      PlanAssistantTurnRequest.safeParse({ text: 'x'.repeat(601), selection: [], version: 1 })
        .success,
    ).toBe(false);
    expect(
      PlanAssistantTurnRequest.safeParse({ text: 'x', selection: Array(21).fill('r'), version: 1 })
        .success,
    ).toBe(false);
    const result = { reader: 'grammar', reply: 'ok', proposal: null, fallback_reason: 'ai_off' };
    expect(PlanAssistantTurnResult.safeParse(result).success).toBe(true);
    expect(PlanAssistantTurnResult.safeParse({ ...result, scene: {} }).success).toBe(false);
  });
});

describe('set_north tool (BF-191, 0.75.0)', () => {
  const ok = {
    name: 'set_north',
    args: { bearing_deg: 30, source: 'user', quote: 'north is 30 degrees' },
  };

  it('is in the closed list and takes a bearing, user or drawing, and a quote', () => {
    expect(PlanToolName.options).toContain('set_north');
    expect(PlanToolCall.safeParse(ok).success).toBe(true);
    expect(PlanToolCall.safeParse({ ...ok, args: { ...ok.args, source: 'drawing' } }).success).toBe(
      true,
    );
    expect(PlanToolCall.safeParse({ ...ok, args: { ...ok.args, bearing_deg: 0 } }).success).toBe(
      true,
    );
  });

  it('refuses site_verified, a bearing out of range, a missing quote and extra keys', () => {
    for (const args of [
      { ...ok.args, source: 'site_verified' },
      { ...ok.args, source: 'from_facing' },
      { ...ok.args, bearing_deg: 360 },
      { ...ok.args, bearing_deg: -0.5 },
      { bearing_deg: 30, source: 'user' },
      { ...ok.args, facing: 'north' },
    ])
      expect(
        PlanToolCall.safeParse({ name: 'set_north', args }).success,
        JSON.stringify(args),
      ).toBe(false);
  });

  it('keeps the stored p2 prompt schema to the DS-045 twelve tools (no seed in BF-191)', () => {
    const text = JSON.stringify(PLAN_EDIT_STEP_P2_JSON_SCHEMA);
    expect(text).toContain('"set_facing"');
    expect(text).not.toContain('set_north');
    const step = { reply: 'ok', tool_calls: [ok], flags: { injection_suspected: false } };
    expect(PlanEditStep.safeParse(step).success).toBe(true);
  });
});

describe('add_lock and remove_lock tools (BF-070, 0.76.0)', () => {
  const call = (args: unknown) => PlanToolCall.safeParse({ name: 'add_lock', args }).success;

  it('are in the closed list', () => {
    expect(PlanToolName.options).toContain('add_lock');
    expect(PlanToolName.options).toContain('remove_lock');
  });

  it('add_lock takes a room reference, outer_walls or plot, with the quote', () => {
    for (const what of [
      { id: 'room3' },
      { type: 'pooja' },
      { name: 'Bedroom 2' },
      { selected: true },
      { towards: 'front', type: 'bedroom' },
      'outer_walls',
      'plot',
    ])
      expect(call({ what, quote: 'keep it' }), JSON.stringify(what)).toBe(true);
    expect(call({ what: { name: 'Bedroom 2' }, size_only: true, quote: 'keep its size' })).toBe(
      true,
    );
  });

  it('add_lock refuses coordinates, a missing quote, unknown kinds and unknown keys', () => {
    for (const args of [
      { what: { x: 1, y: 2 }, quote: 'keep' },
      { what: { position: 'front' }, quote: 'keep' },
      { what: { type: 'pooja' } },
      { what: 'garden', quote: 'keep' },
      { what: { selected: false }, quote: 'keep' },
      { what: 'plot', quote: 'keep', x_mm: 1 },
      { what: { type: 'pooja', name: 'Pooja' }, quote: 'keep' },
    ])
      expect(call(args), JSON.stringify(args)).toBe(false);
  });

  it('remove_lock takes a lock id only', () => {
    const rm = (args: unknown) => PlanToolCall.safeParse({ name: 'remove_lock', args }).success;
    expect(rm({ lock_id: 'lock-1' })).toBe(true);
    expect(rm({ lock_id: 'lock-1', quote: 'x' })).toBe(false);
    expect(rm({ lock_id: 'Lock 1' })).toBe(false);
    expect(rm({})).toBe(false);
  });

  it('leaves the stored p2 prompt schema without the lock tools (no seed in BF-070)', () => {
    const text = JSON.stringify(PLAN_EDIT_STEP_P2_JSON_SCHEMA);
    expect(text).not.toContain('add_lock');
    expect(text).not.toContain('remove_lock');
  });
});

describe('DS-046 explain section', () => {
  it('PlanExplanation caps text at 600 and citations at 6, with a closed reader', () => {
    const ok = { text: 'Why.', citations: [{ rule_id: 'RM-02' }], reader: 'rules' };
    expect(PlanExplanation.safeParse(ok).success).toBe(true);
    expect(PlanExplanation.safeParse({ ...ok, text: 'x'.repeat(601) }).success).toBe(false);
    const seven = Array.from({ length: 7 }, () => ({ rule_id: 'RM-01' }));
    expect(PlanExplanation.safeParse({ ...ok, citations: seven }).success).toBe(false);
    expect(PlanExplanation.safeParse({ ...ok, reader: 'grammar' }).success).toBe(false);
    expect(PlanExplanation.safeParse({ ...ok, source: 'NBC' }).success).toBe(false);
  });

  it('rule ids are engine-shaped; the request is a finding or a variant index', () => {
    for (const id of ['RM-02', 'PL-GEO-04', 'PL-GEN-ROOMS'])
      expect(PlanRuleId.safeParse(id).success).toBe(true);
    for (const id of ['room.min_area', 'rm-02', 'RM', 'RM-02 '])
      expect(PlanRuleId.safeParse(id).success).toBe(false);
    expect(
      PlanExplainRequest.safeParse({
        version: 1,
        target: { kind: 'finding', rule_id: 'RM-02', element_ids: ['room2'] },
      }).success,
    ).toBe(true);
    expect(
      PlanExplainRequest.safeParse({ version: 1, target: { kind: 'variant', index: 2 } }).success,
    ).toBe(true);
    expect(
      PlanExplainRequest.safeParse({ version: 1, target: { kind: 'variant', index: -1 } }).success,
    ).toBe(false);
    expect(
      PlanExplainRequest.safeParse({ version: 1, target: { kind: 'finding', rule_id: 'RM-02' } })
        .success,
    ).toBe(false);
  });

  it('PlanExplainResult is strict', () => {
    const r = {
      explanation: { text: 'Why.', citations: [], reader: 'rules' },
      rules: [],
      sources: [],
      fallback_reason: 'ai_off',
    };
    expect(PlanExplainResult.safeParse(r).success).toBe(true);
    expect(PlanExplainResult.safeParse({ ...r, advice: 'x' }).success).toBe(false);
  });

  it('advice phrases and source words compile and catch their examples', () => {
    const re = PLAN_ADVICE_PHRASES.map((p) => new RegExp(p.pattern, 'i'));
    const hit = (t: string) => re.some((r) => r.test(t));
    for (const t of [
      'The stair is structurally safe.',
      'This wall is load-bearing.',
      'The plan is compliant.',
      'It will be approved.',
      'It is legal.',
      'As per law you must widen it.',
      'You can build this.',
      'A bigger window is guaranteed to help.',
    ])
      expect(hit(t), t).toBe(true);
    expect(hit('Flag for professional review.')).toBe(false);
    expect(new RegExp(PLAN_SOURCE_WORDS_PATTERN, 'i').test('IS 456 sets this')).toBe(true);
    expect(new RegExp(PLAN_SOURCE_WORDS_PATTERN, 'i').test('The kitchen is small.')).toBe(false);
  });
});

describe('BF-091 furniture tools (0.92.0)', () => {
  const call = (name: string, args: unknown) => PlanToolCall.safeParse({ name, args });
  const good: [string, Record<string, unknown>][] = [
    ['place_furniture', { item: 'bed_king', room: { type: 'bedroom' } }],
    [
      'place_furniture',
      {
        item: 'study_chair',
        room: { name: 'Bedroom 2' },
        against: 'north',
        turn: 90,
        count: { value: 2, quote: 'two chairs' },
      },
    ],
    ['move_furniture', { piece: { category: 'sofa' }, to: { against: 'west' } }],
    ['move_furniture', { piece: { id: 'f1' }, to: { next_to: { category: 'bed' } } }],
    ['move_furniture', { piece: { selected: true }, to: { room: { type: 'study' } } }],
    ['rotate_furniture', { piece: { item: 'bed_double', room: { type: 'bedroom' } }, by: 90 }],
    ['remove_furniture', { piece: { item: 'study_table' } }],
    ['replace_furniture', { piece: { category: 'bed' }, with: 'bed_single' }],
    ['furnish_room', { room: { type: 'bedroom' }, style: 'standard' }],
    ['furnish_room', { room: { selected: true }, style: 'minimal' }],
  ];

  it('adds six tools, each parsing', () => {
    for (const n of [
      'place_furniture',
      'move_furniture',
      'rotate_furniture',
      'remove_furniture',
      'replace_furniture',
      'furnish_room',
    ])
      expect(PlanToolName.options).toContain(n);
    for (const [name, args] of good) expect(call(name, args).success, name).toBe(true);
  });

  it('refuses coordinates, sizes and unknown keys in every furniture tool', () => {
    for (const [name, args] of good)
      for (const key of ['x_mm', 'y_mm', 'position', 'x', 'rotation', 'rotation_deg', 'width_mm'])
        expect(call(name, { ...args, [key]: 1 }).success, `${name}.${key}`).toBe(false);
    expect(
      call('move_furniture', { piece: { category: 'sofa' }, to: { x_mm: 1, y_mm: 2 } }).success,
    ).toBe(false);
    expect(call('move_furniture', { piece: { x: 1 }, to: { against: 'west' } }).success).toBe(
      false,
    );
  });

  it('refuses an unquoted count, an unknown key and an odd turn', () => {
    expect(
      call('place_furniture', { item: 'dining_6', room: { type: 'dining' }, count: { value: 2 } })
        .success,
    ).toBe(false);
    expect(
      call('place_furniture', {
        item: 'dining_6',
        room: { type: 'dining' },
        count: { value: 9, quote: '9 tables' },
      }).success,
    ).toBe(false);
    expect(
      call('place_furniture', { item: 'bed_emperor', room: { type: 'bedroom' } }).success,
    ).toBe(false);
    expect(
      call('place_furniture', { item: 'bed_king', room: { type: 'bedroom' }, turn: 45 }).success,
    ).toBe(false);
    expect(call('rotate_furniture', { piece: { category: 'bed' }, by: 0 }).success).toBe(false);
    expect(call('replace_furniture', { piece: { category: 'bed' }, with: 'throne' }).success).toBe(
      false,
    );
    expect(call('furnish_room', { room: { type: 'bedroom' }, style: 'lavish' }).success).toBe(
      false,
    );
  });

  it('are not offered to a model yet', () => {
    const schema = JSON.stringify(PLAN_EDIT_STEP_P2_JSON_SCHEMA);
    for (const [name] of good) expect(schema).not.toContain(`"${name}"`);
  });
});
