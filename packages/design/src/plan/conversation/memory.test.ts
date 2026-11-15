import { describe, expect, it } from 'vitest';
import {
  EDIT_MEMORY_TURNS,
  emptyEditMemory,
  lastChangedRoom,
  markApplied,
  pendingEdit,
  rememberTurn,
  setLatestRooms,
  type MemoryTurn,
} from './memory';

/** BF-072 section 15: the six-turn cap and what "it" means. */

const turn = (text: string, extra: Partial<MemoryTurn> = {}): MemoryTurn => ({
  text,
  kind: 'commands',
  room_ids: [],
  applied: false,
  ...extra,
});
const plan = { rooms: [{ id: 'r1' }, { id: 'r2' }, { id: 'r3' }] } as never;

describe('edit memory', () => {
  it('keeps only the last six turns', () => {
    let m = emptyEditMemory();
    for (let i = 1; i <= 9; i += 1) m = rememberTurn(m, turn(`turn ${i}`));
    expect(EDIT_MEMORY_TURNS).toBe(6);
    expect(m.turns.map((t) => t.text)).toEqual([
      'turn 4',
      'turn 5',
      'turn 6',
      'turn 7',
      'turn 8',
      'turn 9',
    ]);
  });

  it('"it" after an applied change is that room, even after a later proposal', () => {
    let m = rememberTurn(emptyEditMemory(), turn('kitchen bigger', { room_ids: ['r1'] }));
    m = markApplied(m);
    m = rememberTurn(m, turn('remove the store', { room_ids: ['r2'] }));
    expect(lastChangedRoom(m, plan)).toEqual({ ok: true, room_id: 'r1' });
  });

  it('"it" after a proposal only is the proposed room', () => {
    const m = rememberTurn(emptyEditMemory(), turn('kitchen bigger', { room_ids: ['r3'] }));
    expect(lastChangedRoom(m, plan)).toEqual({ ok: true, room_id: 'r3' });
  });

  it('"it" with no history, or a room that is gone, is not known', () => {
    expect(lastChangedRoom(emptyEditMemory(), plan)).toEqual({ ok: false, reason: 'none' });
    const m = rememberTurn(emptyEditMemory(), turn('x', { room_ids: ['gone'], applied: true }));
    expect(lastChangedRoom(m, plan)).toEqual({ ok: false, reason: 'gone' });
  });

  it('questions and answers do not count as changes', () => {
    const m = rememberTurn(emptyEditMemory(), turn('why', { kind: 'answer', room_ids: ['r1'] }));
    expect(lastChangedRoom(m, plan).ok).toBe(false);
  });

  it('markApplied can set the rooms the applied change touched', () => {
    let m = rememberTurn(emptyEditMemory(), turn('add a study', { room_ids: ['r1'] }));
    m = markApplied(m, ['r2', 'r1']);
    expect(m.turns[0]).toMatchObject({ applied: true, room_ids: ['r2', 'r1'] });
    expect(markApplied(m)).toBe(m);
  });

  it('setLatestRooms changes the last turn only', () => {
    let m = rememberTurn(emptyEditMemory(), turn('a', { room_ids: ['r1'] }));
    m = rememberTurn(m, turn('b'));
    m = setLatestRooms(m, ['r3']);
    expect(m.turns.map((t) => t.room_ids)).toEqual([['r1'], ['r3']]);
  });

  it('the open question is the latest turn only', () => {
    const pending = {
      ask: 'size' as const,
      room_id: 'r1',
      side: 'both' as const,
      change: 'grow' as const,
      said: 'make the kitchen bigger',
    };
    let m = rememberTurn(
      emptyEditMemory(),
      turn('make the kitchen bigger', { kind: 'question', pending }),
    );
    expect(pendingEdit(m)).toEqual(pending);
    m = rememberTurn(m, turn('blue sky', { kind: 'not_understood' }));
    expect(pendingEdit(m)).toBeNull();
  });

  it('caps the words at 600 characters', () => {
    const m = rememberTurn(emptyEditMemory(), turn('x'.repeat(900)));
    expect(m.turns[0]!.text).toHaveLength(600);
  });
});
