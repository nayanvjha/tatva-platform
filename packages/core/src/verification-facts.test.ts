import { describe, expect, it } from 'vitest';
import {
  checkRows,
  isVerifiedNow,
  istDay,
  istMonth,
  publicFacts,
  verifiedLine,
  type PublicCheck,
} from './verification-facts';

const AUG12 = '2026-08-12T05:00:00.000Z';
const AUG14 = '2026-08-14T05:00:00.000Z';

describe('dates in India time', () => {
  it('prints the F-28 day form and the month form', () => {
    expect(istDay(AUG12)).toBe('Wed 12 Aug 2026');
    expect(istMonth(AUG12)).toBe('Aug 2026');
  });

  it('uses India time near midnight UTC', () => {
    // 20:00 UTC on 31 Jul is 01:30 on 1 Aug in India.
    expect(istDay('2026-07-31T20:00:00.000Z')).toBe('Sat 1 Aug 2026');
    expect(istMonth('2026-07-31T20:00:00.000Z')).toBe('Aug 2026');
  });
});

describe('publicFacts (P-11, unchanged from P7)', () => {
  it('lists each document, the references and the COA check with their months', () => {
    expect(
      publicFacts(
        {
          verified_at: AUG12,
          checked_doc_types: ['gov_photo_id', 'gst_certificate'],
          coa_checked_at: AUG14,
        },
        2,
      ),
    ).toEqual([
      'Government photo ID: name and photo match the profile. Checked Aug 2026.',
      'Business proof (GST certificate): business is registered. Checked Aug 2026.',
      'Two references: contacted and confirmed. Checked Aug 2026.',
      'Council of Architecture registration: checked Aug 2026.',
    ]);
  });

  it('leaves out the month when not verified and the references when none', () => {
    expect(
      publicFacts(
        { verified_at: null, checked_doc_types: ['gov_photo_id'], coa_checked_at: null },
        0,
      ),
    ).toEqual(['Government photo ID: name and photo match the profile.']);
    expect(
      publicFacts({ verified_at: AUG12, checked_doc_types: [], coa_checked_at: null }, 1),
    ).toEqual(['One reference: contacted and confirmed. Checked Aug 2026.']);
  });
});

const ARCHITECT: PublicCheck[] = [
  { kind: 'coa', doc_type: null, count: null, checked_at: AUG14 },
  { kind: 'references', doc_type: null, count: 2, checked_at: AUG14 },
  { kind: 'business_proof', doc_type: 'gst_certificate', count: null, checked_at: AUG12 },
  { kind: 'gov_photo_id', doc_type: 'gov_photo_id', count: null, checked_at: AUG12 },
];

describe('checkRows (H-33, WEB-PROFILE)', () => {
  it('orders the four checks as the sheet draws them, with F-28 dates', () => {
    expect(checkRows(ARCHITECT, AUG14)).toEqual([
      {
        key: 'gov_photo_id',
        title: 'Government photo ID',
        meaning: 'Name and photo match the profile.',
        checked: 'Checked on Wed 12 Aug 2026',
      },
      {
        key: 'business_proof',
        title: 'Business proof (GST certificate)',
        meaning: 'The business is registered.',
        checked: 'Checked on Wed 12 Aug 2026',
      },
      {
        key: 'references',
        title: 'Two references',
        meaning: 'Contacted and confirmed.',
        checked: 'Checked on Fri 14 Aug 2026',
      },
      {
        key: 'coa',
        title: 'Council of Architecture registration',
        meaning: 'Registration checked by our team.',
        checked: 'Checked on Fri 14 Aug 2026',
      },
    ]);
  });

  it('falls back to the verification month when a check has no date', () => {
    const rows = checkRows(
      [{ kind: 'gov_photo_id', doc_type: 'gov_photo_id', count: null, checked_at: null }],
      AUG12,
    );
    expect(rows[0]!.checked).toBe('Checked Aug 2026');
  });

  it('names one reference in the singular', () => {
    expect(
      checkRows([{ kind: 'references', doc_type: null, count: 1, checked_at: AUG12 }], AUG12)[0]!
        .title,
    ).toBe('One reference');
  });
});

describe('verifiedLine (H-32, WEB-PROFILE)', () => {
  it('names the checks that were done', () => {
    expect(verifiedLine(ARCHITECT, AUG14)).toBe(
      'Verified by Tatva: identity, business and registration checked, Aug 2026',
    );
    expect(
      verifiedLine(
        ARCHITECT.slice(1, 4).filter((c) => c.kind !== 'coa'),
        AUG14,
      ),
    ).toBe('Verified by Tatva: identity and business checked, Aug 2026');
    expect(verifiedLine([ARCHITECT[3]!], AUG14)).toBe(
      'Verified by Tatva: identity checked, Aug 2026',
    );
  });

  it('is null when not verified', () => {
    expect(verifiedLine(ARCHITECT, null)).toBeNull();
  });
});

describe('isVerifiedNow (MVP-D-132, MVP-T2-4)', () => {
  it('is true only for a verification status of verified today', () => {
    expect(isVerifiedNow('verified')).toBe(true);
    for (const lapsed of ['suspended', 'rejected', 'needs_more', 'pending', 'not_started']) {
      expect(isVerifiedNow(lapsed)).toBe(false);
    }
    expect(isVerifiedNow(null)).toBe(false);
    expect(isVerifiedNow(undefined)).toBe(false);
  });
});
