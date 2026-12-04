import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FIXED_LINE } from './copy';

/**
 * PR1.3 copy scan (33-PROJECT-RECORD/02 section 3, D-PR1-23): no wording that suggests Tatva holds,
 * collects or releases money or underwrites the work, and no em dashes.
 */
const files = [
  'copy.ts',
  '../messaging/ProjectEventCard.tsx',
  // W4.04 agreed milestones (PR-04, PR-04a, PR-12 and their parts).
  'milestone-copy.ts',
  'milestone-api.ts',
  'MilestoneParts.tsx',
  'MilestonesScreen.tsx',
  'MilestoneDetailScreen.tsx',
  'MilestoneUpdateScreen.tsx',
  // W4.01 snag list (PR-05, PR-05a, the Add snag sheet and their parts).
  'issue-copy.ts',
  'issue-api.ts',
  'IssueParts.tsx',
  'IssuesScreen.tsx',
  'IssueDetailScreen.tsx',
  'AddSnagSheet.tsx',
  '../../app/record/[id]/issues/index.tsx',
  '../../app/record/[id]/issues/[issueId].tsx',
  // W4.02 structured handover (PR-06 and its parts).
  'handover-copy.ts',
  'handover-api.ts',
  'HandoverParts.tsx',
  'HandoverScreen.tsx',
  '../../app/record/[id]/handover.tsx',
];
const BANNED = [
  /escrow/i,
  /protected/i,
  /guaranteed/i,
  /secure payment/i,
  /\bpaid\b/i,
  /due to tatva/i,
  // W4.04: an agreed amount is never asked for or let go; "due" alone stays for due dates.
  /pay now/i,
  /amount due/i,
  /\brelease\b/i,
];

/**
 * The fixed accept line says, verbatim, that Tatva does not release money (D-PR1-23, tested below).
 * That one negation is the only place the word may stand, so it is taken out before the scan.
 */
const ALLOWED = ['Tatva does not collect, hold or release money.'];
const scanned = (file: string) =>
  ALLOWED.reduce(
    (text, ok) => text.split(ok).join(''),
    readFileSync(join(__dirname, file), 'utf8'),
  );

describe('project record copy', () => {
  it.each(files)('%s has none of the banned words', (file) => {
    const text = scanned(file);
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
    expect(BANNED.some((re) => re.test('Pay now'))).toBe(true);
    expect(BANNED.some((re) => re.test('Amount due on handover'))).toBe(true);
    expect(BANNED.some((re) => re.test('We release the funds'))).toBe(true);
    expect(BANNED.some((re) => re.test('Due 12 December 2026'))).toBe(false);
  });
});
