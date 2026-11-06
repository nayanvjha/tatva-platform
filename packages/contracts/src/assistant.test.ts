import { describe, expect, it } from 'vitest';
import { AiCapabilitiesSetting, AiCapability, AiCapabilityLive } from './ai';
import {
  AssistantBrief,
  AssistantLayoutsRequest,
  AssistantLayoutsResult,
  AssistantSession,
  AssistantStep,
  AssistantToolCall,
  AssistantTurn,
  AssistantTurnRequest,
  BriefConflict,
  BriefPatch,
  BriefWeights,
  DEFAULT_BRIEF_WEIGHTS,
  LengthArg,
  ToldLength,
} from './assistant';

const UUID = '7c1b6d3e-2f4a-4b8c-9d0e-1f2a3b4c5d6e';
const AT = '2026-11-06T10:00:00.000Z';

const brief = {
  room_use: 'master_bedroom',
  people: 2,
  must_keep: ['wardrobe-1'],
  wants: {
    bed_size: 'queen',
    wardrobe: true,
    desk: false,
    seating: 0,
    storage: true,
    tv: false,
    puja_unit: false,
  },
  light_note: 'Morning light matters',
  privacy_note: null,
  style_ids: ['japandi'],
  weights: DEFAULT_BRIEF_WEIGHTS,
  told_lengths: [
    {
      about: 'room_width',
      quote: '3.2 m',
      measurement: {
        value_mm: 3_200,
        state: 'estimated',
        source: 'typed_by_user',
        uncertainty_mm: 320,
        note: 'Told in the assistant',
      },
    },
  ],
};

const step = {
  reply: 'Noted: a queen bed and a wardrobe.',
  brief_patch: { wants: { bed_size: 'queen', wardrobe: true } },
  intent: 'continue',
};

const turn = {
  id: UUID,
  client_turn_id: UUID,
  at: AT,
  member_text: 'A queen bed please',
  reply: 'Noted.',
  ask: null,
  intent: 'continue',
  state_after: 'briefing',
  run_id: null,
  blocked: null,
  tools: ['update_brief', 'check_conflicts'],
  conflicts: [],
};

const conflict = {
  id: 'bed_too_wide:queen',
  kind: 'bed_too_wide',
  rule_id: 'BED-01',
  message: 'The bed and its side space need more width than the room has.',
  numbers: [{ value: 2_820, unit: 'mm', source: 'bed width plus two side strips' }],
};

describe('TB-9 assistant contracts (D-TB-72 to D-TB-77)', () => {
  it('parses a brief, strictly', () => {
    expect(AssistantBrief.safeParse(brief).success).toBe(true);
    expect(AssistantBrief.safeParse({ ...brief, budget: 1 }).success).toBe(false);
    expect(
      AssistantBrief.safeParse({ ...brief, wants: { ...brief.wants, bed_size: 'super_king' } })
        .success,
    ).toBe(false);
  });

  it('keeps weights as whole numbers 0 to 3', () => {
    expect(BriefWeights.safeParse(DEFAULT_BRIEF_WEIGHTS).success).toBe(true);
    expect(BriefWeights.safeParse({ ...DEFAULT_BRIEF_WEIGHTS, storage: 4 }).success).toBe(false);
    expect(BriefWeights.safeParse({ ...DEFAULT_BRIEF_WEIGHTS, storage: 1.5 }).success).toBe(false);
    expect(BriefWeights.safeParse({ ...DEFAULT_BRIEF_WEIGHTS, budget: 1 }).success).toBe(false);
  });

  it('stores a told length only as typed by the member and estimated, never tape', () => {
    const told = brief.told_lengths[0]!;
    expect(ToldLength.safeParse(told).success).toBe(true);
    expect(
      ToldLength.safeParse({ ...told, measurement: { ...told.measurement, source: 'tape' } })
        .success,
    ).toBe(false);
    expect(
      ToldLength.safeParse({
        ...told,
        measurement: { ...told.measurement, state: 'site_verified' },
      }).success,
    ).toBe(false);
  });

  it('LengthArg is a quote from the member with no number field', () => {
    expect(LengthArg.safeParse({ quote: '3.2 m', from: 'member' }).success).toBe(true);
    expect(LengthArg.safeParse({ quote: '3.2 m', from: 'model' }).success).toBe(false);
    expect(LengthArg.safeParse({ quote: '3.2 m', from: 'member', value_mm: 3_200 }).success).toBe(
      false,
    );
  });

  it('AssistantStep parses and rejects coordinate and size keys anywhere (AC-05)', () => {
    expect(AssistantStep.safeParse(step).success).toBe(true);
    expect(
      AssistantStep.safeParse({ ...step, ask: { question: 'Which wall?', suggestions: ['North'] } })
        .success,
    ).toBe(true);
    for (const key of ['x_mm', 'y_mm', 'width_mm', 'depth_mm', 'rotation_deg']) {
      expect(AssistantStep.safeParse({ ...step, [key]: 100 }).success).toBe(false);
      expect(
        AssistantStep.safeParse({ ...step, brief_patch: { ...step.brief_patch, [key]: 100 } })
          .success,
      ).toBe(false);
      expect(
        AssistantStep.safeParse({ ...step, brief_patch: { wants: { desk: true, [key]: 100 } } })
          .success,
      ).toBe(false);
      expect(BriefPatch.safeParse({ objects: [{ id: 'bed-1', [key]: 100 }] }).success).toBe(false);
    }
    expect(AssistantStep.safeParse({ ...step, intent: 'save' }).success).toBe(false);
  });

  it('tool calls have no approve, save, move or resize tool', () => {
    expect(AssistantToolCall.safeParse({ tool: 'propose_layouts' }).success).toBe(true);
    expect(
      AssistantToolCall.safeParse({ tool: 'propose_bench_options', wall: 'north', users: 2 })
        .success,
    ).toBe(true);
    for (const tool of ['approve_design', 'save_scene', 'move', 'apply_commands']) {
      expect(AssistantToolCall.safeParse({ tool }).success).toBe(false);
    }
    expect(
      AssistantToolCall.safeParse({ tool: 'propose_bench_options', wall: 'north', x_mm: 1 })
        .success,
    ).toBe(false);
  });

  it('parses turns, sessions and conflicts', () => {
    expect(BriefConflict.safeParse(conflict).success).toBe(true);
    expect(BriefConflict.safeParse({ ...conflict, kind: 'other' }).success).toBe(false);
    expect(AssistantTurn.safeParse(turn).success).toBe(true);
    expect(AssistantTurn.safeParse({ ...turn, blocked: 'untraced_number' }).success).toBe(true);
    const session = {
      project_id: UUID,
      state: 'conflict',
      brief,
      turns: [turn],
      open_conflicts: [conflict],
      version: 3,
      created_at: AT,
      updated_at: AT,
    };
    expect(AssistantSession.safeParse(session).success).toBe(true);
    expect(
      AssistantSession.safeParse({ ...session, turns: Array.from({ length: 41 }, () => turn) })
        .success,
    ).toBe(false);
    expect(AssistantSession.safeParse({ ...session, state: 'approved' }).success).toBe(false);
  });

  it('turn and layouts requests', () => {
    expect(AssistantTurnRequest.safeParse({ text: 'Hi', client_turn_id: UUID }).success).toBe(true);
    expect(AssistantTurnRequest.safeParse({ text: '   ', client_turn_id: UUID }).success).toBe(
      false,
    );
    expect(
      AssistantTurnRequest.safeParse({ text: 'x'.repeat(1001), client_turn_id: UUID }).success,
    ).toBe(false);
    expect(AssistantTurnRequest.safeParse({ text: 'Hi', client_turn_id: 'abc' }).success).toBe(
      false,
    );
    expect(AssistantLayoutsRequest.safeParse({}).success).toBe(true);
    expect(AssistantLayoutsRequest.safeParse({ anyway: true }).success).toBe(true);
    expect(AssistantLayoutsRequest.safeParse({ anyway: 'yes' }).success).toBe(false);
    expect(
      AssistantLayoutsResult.safeParse({
        method: 'rule_based_layout_v1',
        dna: null,
        candidates: [],
        weights: DEFAULT_BRIEF_WEIGHTS,
        conflicts: [conflict],
        anyway: true,
      }).success,
    ).toBe(true);
  });

  it('design_assistant is a capability; its switch is optional; the live list is unchanged', () => {
    expect(AiCapability.options).toContain('design_assistant');
    expect(AiCapabilityLive.options).not.toContain('design_assistant');
    const four = {
      room_analysis: true,
      design_brief: true,
      room_redesign: false,
      moodboard: false,
    };
    expect(AiCapabilitiesSetting.parse(four).design_assistant).toBeUndefined();
    expect(AiCapabilitiesSetting.safeParse({ ...four, design_assistant: true }).success).toBe(true);
    expect(AiCapabilitiesSetting.safeParse({ ...four, design_assistant: 'on' }).success).toBe(
      false,
    );
  });
});
