import { describe, expect, it } from 'vitest';
import { PlanConversation, PlanConversationTurn } from './index';

/** BF-020 (D-BF-0200): one conversation turn and the list of turns. */

const at = '2026-11-14T10:00:00.000Z';
const person = { id: 't1', at, from: 'person', text: 'A 3BHK house' } as const;
const tatva = {
  id: 't2',
  at,
  from: 'tatva',
  text: 'Bedrooms: 3',
  result: { kind: 'not_understood', reader: 'rule', suggestions: ['A 2BHK flat'] },
} as const;

describe('PlanConversationTurn', () => {
  it('accepts a person turn and a Tatva turn with a result', () => {
    expect(PlanConversationTurn.safeParse(person).success).toBe(true);
    expect(PlanConversationTurn.safeParse(tatva).success).toBe(true);
  });

  it('is strict and checks every field', () => {
    const bad = (v: unknown) => PlanConversationTurn.safeParse(v).success;
    expect(bad({ ...person, extra: 1 })).toBe(false);
    expect(bad({ ...person, from: 'ai' })).toBe(false);
    expect(bad({ ...person, at: 'yesterday' })).toBe(false);
    expect(bad({ ...person, text: 'x'.repeat(2_001) })).toBe(false);
    expect(bad({ ...person, id: '' })).toBe(false);
    expect(
      bad({ ...tatva, result: { kind: 'not_understood', reader: 'ai', suggestions: [] } }),
    ).toBe(false);
  });

  it('PlanConversation holds at most 200 turns', () => {
    const turns = Array.from({ length: 200 }, (_, i) => ({ ...person, id: `t${i}` }));
    expect(PlanConversation.safeParse({ turns }).success).toBe(true);
    expect(PlanConversation.safeParse({ turns: [...turns, person] }).success).toBe(false);
    expect(PlanConversation.safeParse({ turns: [], mode: 'simple' }).success).toBe(false);
  });
});
