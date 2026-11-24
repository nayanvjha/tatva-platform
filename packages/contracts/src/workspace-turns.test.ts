import { describe, expect, it } from 'vitest';
import {
  CreateTurnRequest,
  DuplicateRedesignVersion,
  TURN_STEP_JSON_SCHEMA,
  TurnIntent,
  TurnStep,
  UpdateRedesignVersion,
  WorkspaceTurn,
  chatSuggestions,
} from './index';

const uuid = '11111111-1111-4111-8111-111111111111';

describe('ARD 10 turn contracts', () => {
  it('parses the worked example step', () => {
    const step = TurnStep.parse({
      reply:
        'I will change only the floor to a light oak finish and keep the bed and everything else.',
      intent: {
        kind: 'edit',
        target: { label: 'floor' },
        change: 'light oak wooden floor',
        edit_kind: 'material',
      },
      planned_changes: ['Floor: light oak finish'],
      keep: ['bed'],
    });
    expect(step.intent.kind).toBe('edit');
  });

  it('refuses unknown intent kinds, extra keys and markup', () => {
    expect(TurnIntent.safeParse({ kind: 'call_tool', tool: 'delete' }).success).toBe(false);
    expect(TurnIntent.safeParse({ kind: 'ask', question: 'Which?', extra: 1 }).success).toBe(false);
    expect(TurnIntent.safeParse({ kind: 'ask', question: '<b>Which</b>' }).success).toBe(false);
    expect(
      TurnIntent.safeParse({ kind: 'ask', question: 'Which?', options: ['a', 'b', 'c', 'd', 'e'] })
        .success,
    ).toBe(false);
  });

  it('set_controls refuses server-owned keys', () => {
    expect(
      TurnIntent.safeParse({ kind: 'set_controls', patch: { furnishing: 'minimal' } }).success,
    ).toBe(true);
    for (const patch of [
      { seed: 3 },
      { preferences: { liked_styles: [] } },
      { references: [] },
      { style_id: uuid },
      { prompt: 'x' },
    ]) {
      expect(TurnIntent.safeParse({ kind: 'set_controls', patch }).success).toBe(false);
    }
  });

  it('caps planned changes at five and keep at eight', () => {
    const base = { reply: 'ok', intent: { kind: 'explain', topic: 'limits' }, keep: [] };
    expect(TurnStep.safeParse({ ...base, planned_changes: Array(6).fill('x') }).success).toBe(
      false,
    );
    expect(
      TurnStep.safeParse({ ...base, planned_changes: [], keep: Array(9).fill('x') }).success,
    ).toBe(false);
  });

  it('the JSON schema is an object schema', () => {
    expect((TURN_STEP_JSON_SCHEMA as { type?: string }).type).toBe('object');
  });

  it('turn request takes a nullable version and a selection', () => {
    expect(
      CreateTurnRequest.safeParse({ text: 'hi', version_id: null, nonce: 'a'.repeat(16) }).success,
    ).toBe(true);
    expect(
      CreateTurnRequest.safeParse({
        text: 'paint this',
        version_id: uuid,
        nonce: 'a'.repeat(16),
        selection: { kind: 'box', x: 0.1, y: 0.1, w: 0.2, h: 0.2, mode: 'paint' },
      }).success,
    ).toBe(true);
    expect(
      CreateTurnRequest.safeParse({ text: '', version_id: null, nonce: 'a'.repeat(16) }).success,
    ).toBe(false);
  });

  it('a stored turn reads with action and keep', () => {
    expect(
      WorkspaceTurn.parse({
        id: uuid,
        role: 'assistant',
        text: 'I will change the floor.',
        intent: { kind: 'edit', target: { label: 'floor' }, change: 'oak', edit_kind: 'material' },
        planned_changes: ['Floor: oak'],
        keep: ['bed'],
        action: { kind: 'edit', run_id: uuid, edit_id: uuid },
        status: 'queued',
        run_id: null,
        created_at: '2026-11-25T10:00:00.000Z',
      }).action?.kind,
    ).toBe('edit');
  });

  it('versions: label rename and same-project branch', () => {
    expect(UpdateRedesignVersion.safeParse({ label: 'Warm evening' }).success).toBe(true);
    expect(UpdateRedesignVersion.safeParse({ label: 'x'.repeat(61) }).success).toBe(false);
    expect(UpdateRedesignVersion.safeParse({}).success).toBe(false);
    expect(UpdateRedesignVersion.safeParse({ note: 'n' }).success).toBe(true);
    expect(DuplicateRedesignVersion.safeParse({ same_project: true }).success).toBe(true);
  });

  it('chat suggestions come from the reading', () => {
    expect(chatSuggestions(null)).toEqual([{ kind: 'warmer_light' }]);
    const chips = chatSuggestions({
      furniture: [{ category: 'sofa' }, { category: 'coffee-table' }],
    } as never);
    expect(chips.map((c) => c.label ?? c.kind)).toEqual([
      'sofa',
      'coffee table',
      'floor',
      'warmer_light',
    ]);
  });
});
