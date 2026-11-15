// @vitest-environment jsdom
import type { Lock } from '@tatva/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import {
  conversationKey,
  DRAFT_KEY,
  moveDraftToPlan,
  newDraft,
  readDraft,
  readPlanConversation,
  readPlanLocks,
  writeDraft,
  writePlanConversation,
  writePlanLocks,
} from './draft-store';

/** BF-070 (D-BF-0709): locks are kept only in BF-020's two draft-store keys. */

const AT = '2026-11-14T10:00:00.000Z';
const pooja: Lock = {
  id: 'lock-1',
  kind: 'room',
  room_id: 'room2',
  room_type: 'pooja',
  zone: 'ne',
  level_id: 'l1',
  label: 'Keep the Pooja room',
  quote: 'keep the pooja room',
  created_at: AT,
};
const walls: Lock = {
  id: 'lock-2',
  kind: 'outer_walls',
  label: 'Keep the outside walls',
  quote: null,
  created_at: AT,
};
const turn = {
  id: 't1',
  at: AT,
  from: 'person' as const,
  text: 'keep the pooja room',
};

afterEach(() => window.localStorage.clear());

describe('locks in the draft store (BF-070)', () => {
  it('writes and reads locks back under the draft key', () => {
    const draft = { ...newDraft('abc123'), locks: [pooja, walls] };
    expect(writeDraft(draft)).toBe(true);
    expect(readDraft()!.locks).toEqual([pooja, walls]);
  });

  it('still reads a draft saved before BF-070 (no locks field)', () => {
    window.localStorage.setItem(DRAFT_KEY, JSON.stringify(newDraft('abc123')));
    const d = readDraft()!;
    expect(d.id).toBe('abc123');
    expect(d.locks).toBeUndefined();
  });

  it('drops a damaged lock and keeps the rest', () => {
    const raw = {
      ...newDraft('abc123'),
      locks: [pooja, { ...walls, x_mm: 4 }, { id: 'bad', kind: 'garden' }, 'nonsense', walls],
    };
    window.localStorage.setItem(DRAFT_KEY, JSON.stringify(raw));
    expect(readDraft()!.locks).toEqual([pooja, walls]);
    window.localStorage.setItem(DRAFT_KEY, JSON.stringify({ ...newDraft('abc123'), locks: 'x' }));
    expect(readDraft()!.locks).toEqual([]);
  });

  it('moves the locks with the conversation when a plan is made, and keeps them on plan writes', () => {
    writeDraft({ ...newDraft('abc123'), conversation: { turns: [turn] }, locks: [pooja] });
    expect(moveDraftToPlan('plan1')).toBe(true);
    expect(window.localStorage.getItem(DRAFT_KEY)).toBeNull();
    expect(readPlanConversation('plan1')!.turns).toHaveLength(1);
    expect(readPlanLocks('plan1')).toEqual([pooja]);
    // Writing turns keeps the locks; writing locks keeps the turns.
    expect(writePlanConversation('plan1', { turns: [turn, { ...turn, id: 't2' }] })).toBe(true);
    expect(readPlanLocks('plan1')).toEqual([pooja]);
    expect(writePlanLocks('plan1', [pooja, walls])).toBe(true);
    expect(readPlanConversation('plan1')!.turns).toHaveLength(2);
    expect(readPlanLocks('plan1')).toEqual([pooja, walls]);
  });

  it('under the plan key, a damaged lock is dropped and the turns still read', () => {
    window.localStorage.setItem(
      conversationKey('plan2'),
      JSON.stringify({ turns: [turn], locks: [{ ...pooja, zone: 'centre' }, walls] }),
    );
    expect(readPlanLocks('plan2')).toEqual([walls]);
    expect(readPlanConversation('plan2')!.turns).toHaveLength(1);
  });

  it('a plan with no locks stores just its turns, as before', () => {
    writePlanConversation('plan3', { turns: [turn] });
    expect(JSON.parse(window.localStorage.getItem(conversationKey('plan3'))!)).toEqual({
      turns: [turn],
    });
    expect(readPlanLocks('plan3')).toEqual([]);
  });
});
