import { describe, expect, it } from 'vitest';
import {
  ChatFigure,
  ChatToolCall,
  CreateProjectMemoryRequest,
  PROJECT_CHAT_STEP_JSON_SCHEMA,
  ProjectChatStep,
  TURN_STEP_JSON_SCHEMA,
  TurnStep,
  WorkspaceTurn,
} from './index';

const base = {
  reply: 'The bed side gap is about {r1.n1}.',
  intent: { kind: 'explain', topic: 'design' },
  planned_changes: [],
  keep: [],
};

describe('AI3-06 project chat contracts', () => {
  it('a step names tools from the closed list only, at most four', () => {
    expect(ProjectChatStep.safeParse({ ...base, tool_calls: [] }).success).toBe(true);
    expect(
      ProjectChatStep.safeParse({
        ...base,
        tool_calls: [
          { tool: 'check_clearances' },
          { tool: 'size_pieces', wall: 'north', people: 3 },
        ],
      }).success,
    ).toBe(true);
    for (const tool of ['save_scene', 'queue_generation', 'approve_design', 'move']) {
      expect(ChatToolCall.safeParse({ tool }).success).toBe(false);
    }
    expect(ChatToolCall.safeParse({ tool: 'check_clearances', x_mm: 1 }).success).toBe(false);
    const five = Array.from({ length: 5 }, () => ({ tool: 'compute_quantities' }));
    expect(ProjectChatStep.safeParse({ ...base, tool_calls: five }).success).toBe(false);
    expect(ProjectChatStep.safeParse(base).success).toBe(false);
  });

  it('leaves TurnStep and its stored schema as they were', () => {
    expect(TurnStep.safeParse({ ...base, tool_calls: [] }).success).toBe(false);
    expect(TURN_STEP_JSON_SCHEMA).not.toEqual(PROJECT_CHAT_STEP_JSON_SCHEMA);
    const props = (PROJECT_CHAT_STEP_JSON_SCHEMA as { properties: Record<string, unknown> })
      .properties;
    expect(Object.keys(props)).toEqual([
      'reply',
      'intent',
      'planned_changes',
      'keep',
      'tool_calls',
    ]);
  });

  it('a figure is tagged estimate or measured and cites a result number', () => {
    const f = {
      ref: 'r1.n2',
      tool: 'check_clearances',
      value: 600,
      unit: 'mm',
      label: 'bed side gap',
      basis: 'estimate',
    };
    expect(ChatFigure.safeParse(f).success).toBe(true);
    expect(ChatFigure.safeParse({ ...f, basis: 'guess' }).success).toBe(false);
    expect(ChatFigure.safeParse({ ...f, ref: 'x' }).success).toBe(false);
    const turn = {
      id: '00000000-0000-4000-8000-000000000001',
      role: 'assistant',
      text: 'ok',
      intent: null,
      planned_changes: null,
      status: 'done',
      run_id: null,
      created_at: '2026-12-01T00:00:00.000Z',
    };
    expect(WorkspaceTurn.safeParse(turn).success).toBe(true);
    expect(WorkspaceTurn.safeParse({ ...turn, figures: [f] }).success).toBe(true);
  });

  it('a memory line is plain words of the allowed kinds', () => {
    expect(CreateProjectMemoryRequest.parse({ text: 'Keep the pooja corner' })).toEqual({
      kind: 'requirement',
      text: 'Keep the pooja corner',
    });
    expect(CreateProjectMemoryRequest.safeParse({ text: '<b>x</b>' }).success).toBe(false);
    expect(CreateProjectMemoryRequest.safeParse({ text: 'x', kind: 'secret' }).success).toBe(false);
    expect(CreateProjectMemoryRequest.safeParse({ text: 'x', approved: true }).success).toBe(false);
  });
});
