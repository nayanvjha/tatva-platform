import { describe, expect, it } from 'vitest';
import { keepFromMessages, keptTarget, mergeKeep, readKeep } from './keep-list';

// RR-5: every message below is a TEST FIXTURE written for these tests, not member data.

describe('readKeep', () => {
  it.each([
    ['Keep the wall colour exactly the same', ['wall colour']],
    ['keep the wall color the same', ['wall colour']],
    ['More luxurious but do not change the floor', ['floor']],
    ["Don't touch the sofa and the rug please", ['sofa', 'rug']],
    ['Leave the ceiling as it is', ['ceiling']],
    ['The curtains should stay', ['curtains']],
    ['keep the bed, change the floor to light oak', ['bed']],
    ['floor mat badlo', ['floor']],
    ['Keep my TV unit unchanged.', ['tv unit']],
  ])('"%s" keeps %j', (words, add) => {
    expect(readKeep(words).add).toEqual(add);
  });
  it.each([
    'Make the sofa beige',
    'Warm lighting',
    'Add a wooden TV unit',
    'keep it bright and airy',
    'Keep everything else the same',
    'keep the room the same but more modern',
  ])('"%s" keeps nothing', (words) => {
    expect(readKeep(words).add).toEqual([]);
  });
  it('reads a release', () => {
    expect(readKeep('You can change the floor now').release).toEqual(['floor']);
    expect(readKeep('no need to keep the sofa the same').release).toEqual(['sofa']);
    expect(readKeep('The rug can change').release).toEqual(['rug']);
  });
});

describe('mergeKeep', () => {
  it('builds the list across a conversation and lets items go', () => {
    let list: string[] = [];
    list = mergeKeep(list, 'Keep the wall colour exactly the same');
    list = mergeKeep(list, 'Make the sofa beige');
    list = mergeKeep(list, 'More luxurious but do not change the floor');
    expect(list).toEqual(['wall colour', 'floor']);
    list = mergeKeep(list, 'Warm lighting');
    expect(list).toEqual(['wall colour', 'floor']);
    list = mergeKeep(list, 'change the floor now');
    expect(list).toEqual(['wall colour']);
    list = mergeKeep(list, 'You can change the wall colour');
    expect(list).toEqual([]);
  });
  it('a plain change of a kept item releases it; a negated one does not', () => {
    expect(mergeKeep(['sofa'], 'Make the sofa beige')).toEqual([]);
    expect(mergeKeep(['sofa'], 'do not change the sofa')).toEqual(['sofa']);
    expect(mergeKeep(['floor'], 'change the cushions to olive')).toEqual(['floor']);
  });
  it('caps the list at twelve, newest last', () => {
    let list: string[] = [];
    for (let i = 0; i < 15; i += 1) list = mergeKeep(list, `keep the item${i} the same`);
    expect(list).toHaveLength(12);
    expect(list.at(-1)).toBe('item14');
  });
  it('rebuilds a list from stored member messages, oldest first', () => {
    expect(
      keepFromMessages([
        'Keep the wall colour exactly the same',
        'do not change the floor',
        'you can change the floor',
      ]),
    ).toEqual(['wall colour']);
  });
  it('finds a kept edit target', () => {
    expect(keptTarget(['wall colour', 'floor'], 'floors')).toBe('floor');
    expect(keptTarget(['floor'], 'sofa')).toBeNull();
  });
});
