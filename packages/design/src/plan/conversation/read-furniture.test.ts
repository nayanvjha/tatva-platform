import type { InterpretResult, PlanScene, PlanToolCall } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { applyPlanCommands } from '../commands';
import { buildRoomHouse } from '../__fixtures__/room-plans';
import { furnishRoom } from '../furniture/furnish';
import { type EditContext, interpretEdit, readEdit } from './interpret-edit';
import { emptyEditMemory, rememberTurn } from './memory';
import { FURNITURE_SUGGESTIONS } from './read-furniture';

/**
 * BF-091 requirement 6: every furniture pattern, in English, Hindi and Hinglish, on the room house
 * with Bedroom 1 (master) and Bedroom 2 furnished and the living room furnished (f1 King-size bed,
 * f4 Double bed, f7 Three-seat sofa and so on). Bedroom 3 is empty.
 */
function house(): PlanScene {
  let h = buildRoomHouse();
  for (const id of ['room6', 'room8', 'room1'])
    h = applyPlanCommands(h, furnishRoom(h, id, 'standard').commands);
  return h;
}
const H = house();
const ctx = (extra: Partial<EditContext> = {}): EditContext => ({
  plan: H,
  furniture: true,
  ...extra,
});
const read = (s: string, extra: Partial<EditContext> = {}) => interpretEdit(s, ctx(extra));
const calls = (r: InterpretResult): PlanToolCall[] => (r.kind === 'commands' ? r.commands : []);
const one = (s: string, extra: Partial<EditContext> = {}) => {
  const r = read(s, extra);
  expect(r.kind, `${s}: ${JSON.stringify(r)}`).toBe('commands');
  return calls(r)[0]!;
};
const room = (name: string) => H.rooms.find((r) => r.name === name)!.id;

describe('BF-091 furniture reader: English', () => {
  it.each([
    ['add a king-size bed in bedroom 3', 'bed_king', 'Bedroom 3'],
    ['put a queen bed in bedroom 3', 'bed_queen', 'Bedroom 3'],
    ['place a double bed in bedroom 3', 'bed_double', 'Bedroom 3'],
    ['add a single bed to bedroom 3', 'bed_single', 'Bedroom 3'],
    ['put a six-seater dining table in the dining room', 'dining_6', 'Dining'],
    ['add a 3 seater sofa', 'sofa_3seat', 'Living'],
    ['add an L-shaped sofa to the living room', 'sofa_l', 'Living'],
    ['add a wardrobe to bedroom 3', 'wardrobe_2door', 'Bedroom 3'],
    ['add a study table in bedroom 3', 'study_table', 'Bedroom 3'],
    ['add a pooja unit to the pooja room', 'pooja_unit', 'Pooja'],
  ])('%s', (s, item, name) => {
    expect(one(s)).toEqual({ name: 'place_furniture', args: { item, room: { id: room(name) } } });
  });

  it('reads a count with its quote and a wall side', () => {
    expect(one('add two side tables to bedroom 3')).toEqual({
      name: 'place_furniture',
      args: {
        item: 'side_table',
        room: { id: room('Bedroom 3') },
        count: { value: 2, quote: 'two side tables' },
      },
    });
    expect(one('put a wardrobe against the west wall of bedroom 3').args).toMatchObject({
      against: 'west',
    });
  });

  it('turn, move, remove, replace and furnish', () => {
    expect(one('turn the king-size bed')).toEqual({
      name: 'rotate_furniture',
      args: { piece: { id: 'f1' }, by: 90 },
    });
    expect(one('turn the sofa around').args).toMatchObject({ by: 180 });
    expect(one('move the sofa to the other wall')).toMatchObject({
      name: 'move_furniture',
      args: { piece: { id: 'f7' }, to: { against: expect.any(String) } },
    });
    expect(one('move the sofa to the north wall').args).toEqual({
      piece: { id: 'f7' },
      to: { against: 'north' },
    });
    expect(one('move the coffee table to bedroom 3').args).toEqual({
      piece: { id: 'f8' },
      to: { room: { id: room('Bedroom 3') } },
    });
    expect(one('remove the side table in bedroom 2')).toMatchObject({
      name: 'remove_furniture',
      args: { piece: { id: 'f6' } },
    });
    expect(one('delete the tv unit').args).toEqual({ piece: { id: 'f9' } });
    expect(one('replace the double bed with a single bed')).toEqual({
      name: 'replace_furniture',
      args: { piece: { id: 'f4' }, with: 'bed_single' },
    });
    expect(one('furnish bedroom 3')).toEqual({
      name: 'furnish_room',
      args: { room: { id: room('Bedroom 3') }, style: 'standard' },
    });
    expect(one('furnish the kitchen with the basics').args).toMatchObject({ style: 'minimal' });
  });
});

describe('BF-091 furniture reader: Hindi and Hinglish', () => {
  it.each([
    ['bedroom 3 mein bed lagao', 'place_furniture'],
    ['bedroom 3 mein king size bed lagao', 'place_furniture'],
    ['dining mein chhe log ke liye dining table lagao', 'place_furniture'],
    ['living room mein sofa chahiye', 'place_furniture'],
    ['sofa hata do', 'remove_furniture'],
    ['tv unit hata do', 'remove_furniture'],
    ['king size bed ghuma do', 'rotate_furniture'],
    ['sofa ko north wall pe khiskao', 'move_furniture'],
    ['bedroom 3 ko furnish karo', 'furnish_room'],
    ['double bed ki jagah single bed lagao', 'replace_furniture'],
    ['डबल बेड हटा दो', 'remove_furniture'],
    ['सोफा हटा दो', 'remove_furniture'],
    ['बेडरूम 3 में अलमारी लगाओ', 'place_furniture'],
  ])('%s', (s, name) => {
    expect(one(s).name).toBe(name);
  });

  it('"chhe log ke liye dining table" is the six-seat set', () => {
    expect(one('dining mein chhe log ke liye dining table lagao').args).toMatchObject({
      item: 'dining_6',
    });
  });
});

describe('BF-091 furniture reader: questions, memory and the switch', () => {
  it('asks which piece, never guesses, and a tapped chip finishes the change', () => {
    const asked = readEdit('turn the bed', ctx());
    expect(asked.result).toEqual({
      kind: 'question',
      reader: 'rule',
      question: 'Which bed do you mean?',
      options: [
        { id: 'f1', label: 'King-size bed in Bedroom 1' },
        { id: 'f4', label: 'Double bed in Bedroom 2' },
      ],
    });
    const m = rememberTurn(emptyEditMemory(), {
      text: 'turn the bed',
      kind: 'question',
      room_ids: [],
      applied: false,
      ...(asked.pending ? { pending: asked.pending } : {}),
    });
    expect(one('Double bed in Bedroom 2', { memory: m })).toEqual({
      name: 'rotate_furniture',
      args: { piece: { id: 'f4' }, by: 90 },
    });
  });

  it('a plural piece takes its count; a room chip finishes a placement with its own summary', () => {
    expect(one('add 4 king-size beds to bedroom 3').args).toEqual({
      item: 'bed_king',
      room: { id: room('Bedroom 3') },
      count: { value: 4, quote: '4 king-size beds' },
    });
    const asked = readEdit('add a king-size bed', ctx());
    const m = rememberTurn(emptyEditMemory(), {
      text: 'add a king-size bed',
      kind: 'question',
      room_ids: [],
      applied: false,
      ...(asked.pending ? { pending: asked.pending } : {}),
    });
    const r = read('Bedroom 3', { memory: m });
    expect(r).toMatchObject({
      kind: 'commands',
      summary: 'Add King-size bed to Bedroom 3',
      commands: [
        { name: 'place_furniture', args: { item: 'bed_king', room: { id: room('Bedroom 3') } } },
      ],
    });
  });

  it('asks which room when the piece could go in several', () => {
    const r = read('add a king-size bed');
    expect(r).toMatchObject({
      kind: 'question',
      question: 'Which room should the King-size bed go in?',
    });
  });

  it('"it" is the last piece changed', () => {
    expect(one('turn it', { last_piece: 'f9' }).args).toEqual({ piece: { id: 'f9' }, by: 90 });
  });

  it('says plainly when a piece is unknown or missing', () => {
    expect(read('add a table to bedroom 3')).toEqual({
      kind: 'not_understood',
      reader: 'rule',
      suggestions: [...FURNITURE_SUGGESTIONS],
    });
    expect(read('remove the study table')).toMatchObject({
      kind: 'answer',
      text: 'There is no study table on the plan yet.',
    });
  });

  it('with the switch off, a furniture sentence gets the switch-off line', () => {
    expect(interpretEdit('add a king-size bed', { plan: H })).toEqual({
      kind: 'answer',
      reader: 'rule',
      text: 'Furniture is not available in this version yet.',
      sources: [],
    });
  });

  it('room sentences are unchanged', () => {
    expect(one('remove the store').name).toBe('remove_room');
    expect(one('add a study next to the living room').name).toBe('add_room');
    expect(one('make the kitchen 2 ft bigger').name).toBe('resize_room_by');
  });
});
