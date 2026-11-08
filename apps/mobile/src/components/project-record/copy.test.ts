import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FIXED_LINE } from './copy';

/**
 * PR1.3 copy scan (33-PROJECT-RECORD/02 section 3, D-PR1-23): no wording that suggests Tatva holds,
 * collects or releases money or underwrites the work, and no em dashes.
 */
const files = ['copy.ts', '../messaging/ProjectEventCard.tsx'];
const BANNED = [
  /escrow/i,
  /protected/i,
  /guaranteed/i,
  /secure payment/i,
  /\bpaid\b/i,
  /due to tatva/i,
];

describe('project record copy', () => {
  it.each(files)('%s has none of the banned words', (file) => {
    const text = readFileSync(join(__dirname, file), 'utf8');
    for (const re of BANNED)
      expect({ file, word: re.source, found: re.test(text) }).toEqual({
        file,
        word: re.source,
        found: false,
      });
  });

  it.each(files)('%s has no em dash', (file) => {
    expect(readFileSync(join(__dirname, file), 'utf8')).not.toMatch(/—/);
  });

  it('the fixed accept line is verbatim', () => {
    expect(FIXED_LINE('Ankit Mehra')).toBe(
      'Tatva records what you and Ankit Mehra agreed. Tatva does not collect, hold or release money.',
    );
  });

  it('the scan would catch a banned word', () => {
    expect(BANNED.some((re) => re.test('Your payment is protected'))).toBe(true);
    expect(BANNED.some((re) => re.test('Amount paid'))).toBe(true);
  });
});
