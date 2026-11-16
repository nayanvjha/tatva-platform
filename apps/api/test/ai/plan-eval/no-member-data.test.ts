import { describe, expect, it } from 'vitest';
import {
  loadBriefSet,
  loadEditFurnitureSet,
  loadEditSet,
  loadEditV2Set,
  loadInjectionSet,
  loadInterpretSet,
  loadVastuEditSet,
  rawSetTexts,
} from './sets';

/**
 * DS-043 sub-task 12 (R-22): the Studio AI sets are hand-written. A set fails if it holds a phone
 * number, an email, a file or upload id, a web address, a key-like secret, or misses the note that
 * says it holds no member data.
 */

const BANNED: [string, RegExp][] = [
  ['phone number', /(?:\+?91[\s-]?)?(?<!\d)[6-9]\d{9}(?!\d)/],
  ['email', /[\w.+-]+@[\w-]+\.[\w.]+/],
  ['uuid (file or upload id)', /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i],
  ['storage key or url', /https?:\/\/|s3:\/\/|\buploads?\/[\w-]+/i],
  ['key-like secret', /\b(?:sk|pk|rk)[-_][A-Za-z0-9]{16,}|AKIA[0-9A-Z]{16}|\b[A-Fa-f0-9]{32,}\b/],
  ['PIN code', /\b[1-9]\d{5}\b/],
];

describe('no member data in the Studio AI sets (R-22)', () => {
  it.each(rawSetTexts())('$file holds no phone, email, id, address or secret', ({ text }) => {
    for (const [name, re] of BANNED) expect(re.exec(text)?.[0], name).toBeUndefined();
  });

  it('every set says it is hand-written with no member data', () => {
    for (const s of [
      loadBriefSet(),
      loadEditSet(),
      loadInjectionSet(),
      loadEditV2Set(),
      loadVastuEditSet(),
      loadEditFurnitureSet(),
      loadInterpretSet(),
    ]) {
      expect(s.note).toContain('R-22');
      expect(s.note.toLowerCase()).toContain('hand-written');
    }
  });

  it('the scan catches what it looks for', () => {
    const planted = 'call 9876543210 or a@b.co, file 0b0c3c3e-1111-4222-8333-444455556666';
    expect(BANNED.filter(([, re]) => re.test(planted)).map(([n]) => n)).toEqual([
      'phone number',
      'email',
      'uuid (file or upload id)',
    ]);
  });
});
