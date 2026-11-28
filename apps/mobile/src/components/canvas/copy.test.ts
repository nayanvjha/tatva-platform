import { COPY, fmt } from './copy';

describe('canvas copy', () => {
  const keys = Object.keys(COPY);

  it('has no empty string', () => {
    for (const k of keys) expect((COPY as Record<string, string>)[k]!.trim()).not.toBe('');
  });

  it('keys every string by the screen or component it belongs to', () => {
    const allowed = /^(C01|C04|B01|B02|B05|B06|AI)\./;
    for (const k of keys) expect(k).toMatch(allowed);
  });

  it('never writes a number that is `{n}` in settings, and has no em dash', () => {
    for (const v of Object.values(COPY)) {
      expect(v).not.toMatch(/\{n\}/);
      expect(v).not.toContain('—');
    }
  });

  it('reads the key lines exactly as the prompts write them', () => {
    expect(COPY['C04.alreadyOnBoard']).toBe('Already on this board');
    expect(COPY['C04.guest']).toBe('Sign in to make boards and save ideas.');
    expect(COPY['B01.empty.title']).toBe('Gather a room before you build it.');
    expect(COPY['C01.thin.title']).toBe('The first finished rooms are on their way.');
    expect(COPY['AI.tag']).toBe('Made with Tatva AI');
  });
});

describe('copy formatters', () => {
  it('writes the room first in a board meta line, as prompt 61 does', () => {
    expect(fmt.boardMeta('Living room', 9)).toBe('Living room · 9 items');
    expect(fmt.boardMeta('Balcony', 1)).toBe('Balcony · 1 item');
    expect(fmt.boardMeta(null, 0)).toBe('0 items');
  });

  it('names a tile as "{room}, by {professional}, saved or not saved"', () => {
    expect(fmt.ideaLabel('Bedroom', 'Kavya R.', false)).toBe('Bedroom, by Kavya R., not saved');
    expect(fmt.ideaLabel('Bedroom', 'Kavya R.', true)).toBe('Bedroom, by Kavya R., saved');
  });

  it('writes the save and end lines with the name in them', () => {
    expect(fmt.savedTo('Our bedroom')).toBe('Saved to Our bedroom');
    expect(fmt.endTitleRoom('Bedroom')).toBe("You've seen every Bedroom idea so far.");
    expect(fmt.duplicateName('Bedroom')).toBe('You already have a board called Bedroom.');
  });

  it('gives a card an accessible name with view-only in it', () => {
    expect(fmt.cardLabel('Living room', 14, 'Ananya Mehra', '5:00 pm')).toBe(
      'Board: Living room, 14 items, view only, from Ananya Mehra, 5:00 pm. Opens board.',
    );
  });
});
