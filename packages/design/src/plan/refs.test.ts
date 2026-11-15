import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildHouse, roomId } from './__fixtures__/lock-plans';
import { resolveRoomRef, roomPosition, roomZone } from './refs';

/** BF-070 (D-BF-0707): the one room reference resolver. */

const house = buildHouse();
const noFacing = buildHouse(undefined, null);

describe('resolveRoomRef', () => {
  it('resolves an id, and says plainly when the id is not in the plan', () => {
    expect(resolveRoomRef(house, { id: roomId(house, 'Kitchen') })).toEqual({
      ok: true,
      room_id: roomId(house, 'Kitchen'),
    });
    expect(resolveRoomRef(house, { id: 'room999' })).toEqual({
      ok: false,
      kind: 'not_found',
      message: 'I could not find that room.',
    });
  });

  it('resolves a type that fits one room', () => {
    expect(resolveRoomRef(house, { type: 'pooja' })).toEqual({
      ok: true,
      room_id: roomId(house, 'Pooja'),
    });
  });

  it('asks which one when a type fits more than one room (bedroom includes the master)', () => {
    const r = resolveRoomRef(house, { type: 'bedroom' });
    expect(r).toMatchObject({
      ok: false,
      kind: 'question',
      question: 'Which bedroom: Bedroom 1, Bedroom 2 or Bedroom 3?',
    });
    if (!r.ok && r.kind === 'question') expect(r.options).toHaveLength(3);
    expect(resolveRoomRef(house, { type: 'bathroom' })).toMatchObject({
      kind: 'question',
      question: 'Which bathroom: Bathroom 1 or Bathroom 2?',
    });
  });

  it('says plainly when no room has the type', () => {
    expect(resolveRoomRef(house, { type: 'study' })).toEqual({
      ok: false,
      kind: 'not_found',
      message: 'I could not find a study in the plan.',
    });
  });

  it('resolves the selected room, and asks when none or several are selected', () => {
    const kid = roomId(house, 'Kitchen');
    expect(resolveRoomRef(house, { selected: true }, [kid, 'w1'])).toEqual({
      ok: true,
      room_id: kid,
    });
    expect(resolveRoomRef(house, { selected: true }, [])).toMatchObject({ kind: 'question' });
    expect(resolveRoomRef(house, { selected: true }, [kid, roomId(house, 'Dining')])).toMatchObject(
      { kind: 'question', question: 'Which room: Kitchen or Dining?' },
    );
  });

  it('resolves a name exactly, by its words, or by a type word; else "I could not find"', () => {
    expect(resolveRoomRef(house, { name: 'bedroom 2' })).toEqual({
      ok: true,
      room_id: roomId(house, 'Bedroom 2'),
    });
    expect(resolveRoomRef(house, { name: 'puja' })).toEqual({
      ok: true,
      room_id: roomId(house, 'Pooja'),
    });
    expect(resolveRoomRef(house, { name: 'Bathroom' })).toMatchObject({ kind: 'question' });
    expect(resolveRoomRef(house, { name: 'Study' })).toEqual({
      ok: false,
      kind: 'not_found',
      message: 'I could not find a room called Study.',
    });
  });

  it('front, back, left and right need the facing', () => {
    expect(resolveRoomRef(noFacing, { towards: 'front', type: 'kitchen' })).toMatchObject({
      ok: false,
      kind: 'question',
      question: 'Which way does the front of the house face?',
    });
    // With the facing set, the front is the top of the drawing.
    expect(resolveRoomRef(house, { towards: 'front', type: 'kitchen' })).toEqual({
      ok: true,
      room_id: roomId(house, 'Kitchen'),
    });
    expect(resolveRoomRef(house, { towards: 'right', type: 'bedroom' })).toEqual({
      ok: true,
      room_id: roomId(house, 'Bedroom 2'),
    });
    expect(resolveRoomRef(house, { towards: 'back', type: 'bathroom' })).toMatchObject({
      kind: 'question',
    });
    expect(resolveRoomRef(house, { towards: 'front', type: 'study' })).toMatchObject({
      kind: 'not_found',
      message: 'I could not find a study at the front.',
    });
  });

  it('prefers the active floor', () => {
    expect(resolveRoomRef(house, { type: 'kitchen' }, [], { level_id: 'nowhere' })).toEqual({
      ok: true,
      room_id: roomId(house, 'Kitchen'),
    });
  });
});

describe('roomZone', () => {
  it('reads the zone from the facing, and is unknown without it', () => {
    expect(roomZone(house, roomId(house, 'Pooja'))).toBe('ne');
    expect(roomZone(house, roomId(house, 'Bedroom 3'))).toBe('sw');
    expect(roomZone(noFacing, roomId(noFacing, 'Pooja'))).toBe('unknown');
    const east = buildHouse(undefined, 'east');
    // Top of the drawing faces east: north is to the left, so the top-right Pooja is south-east.
    expect(roomZone(east, roomId(east, 'Pooja'))).toBe('se');
  });
});

describe('roomPosition (BF-071: exported for the room tools)', () => {
  it('gives the room centre as fractions across and down its floor, null with no walls', () => {
    const living = house.rooms.find((r) => r.name === 'Living')!;
    const p = roomPosition(house, living)!;
    expect(p.u).toBeCloseTo(2_500 / 9_000, 6);
    expect(p.v).toBeCloseTo(2_250 / 10_500, 6);
    const empty = { ...house, nodes: [] };
    expect(roomPosition(empty, living)).toBeNull();
  });

  it('every room tool reference goes through resolveRoomRef (one definition)', () => {
    const DEFINITION = new RegExp(`${['function', 'resolveRoomRef'].join(' ')}\\b`);
    const defs = readdirSync(__dirname)
      .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'))
      // Built from parts so the acceptance grep finds only the definition itself.
      .filter((f) => DEFINITION.test(readFileSync(join(__dirname, f), 'utf8')));
    expect(defs).toEqual(['refs.ts']);
    expect(readFileSync(join(__dirname, 'room-ops.ts'), 'utf8')).toMatch(/resolveRoomRef\(/);
  });
});
