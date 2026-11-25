import { describe, expect, it } from 'vitest';
import { avatarRow, colourFor, PRESENCE_COLOURS, STATUS_WORDS } from './realtime';

/** G-16: the faces row, a stable colour per person, and the status words (never colour alone). */
describe('realtime presence', () => {
  it('shows up to four faces, then +n', () => {
    expect(avatarRow([1, 2, 3])).toEqual({ shown: [1, 2, 3], more: 0 });
    expect(avatarRow([1, 2, 3, 4, 5, 6])).toEqual({ shown: [1, 2, 3, 4], more: 2 });
  });
  it('gives each connection one named colour', () => {
    expect(colourFor(7)).toBe(colourFor(7));
    expect(PRESENCE_COLOURS).toContain(colourFor(123456));
  });
  it('words every status; paused says changes still save', () => {
    expect(STATUS_WORDS).toEqual({
      connecting: 'Connecting',
      live: 'Live',
      reconnecting: 'Reconnecting',
      paused: 'Live editing paused. Your changes still save.',
    });
  });
});
