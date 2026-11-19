import { describe, expect, it } from 'vitest';
import { reviewerEligible, type ReviewerRecord } from './eligibility';

const pro: ReviewerRecord = {
  professional_id: 'p',
  user_id: 'u',
  display_name: 'Meera Rao',
  verification_status: 'verified',
  verification_suspended_at: null,
  coa_registration_no: 'CA/2010/12345',
  coa_checked_at: '2026-10-01T00:00:00.000Z',
  category_slug: 'architects',
  user_status: 'active',
};

describe('reviewerEligible (DS-054 item 1)', () => {
  it('nobody allows no one', () => {
    expect(reviewerEligible(pro, { policy: 'nobody' })).toBe(false);
  });
  it('verified_professional: verified, not suspended, active', () => {
    expect(reviewerEligible(pro, { policy: 'verified_professional' })).toBe(true);
    expect(
      reviewerEligible(
        { ...pro, verification_status: 'pending' },
        { policy: 'verified_professional' },
      ),
    ).toBe(false);
    expect(
      reviewerEligible(
        { ...pro, verification_suspended_at: '2026-11-01T00:00:00.000Z' },
        { policy: 'verified_professional' },
      ),
    ).toBe(false);
    expect(
      reviewerEligible({ ...pro, user_status: 'suspended' }, { policy: 'verified_professional' }),
    ).toBe(false);
  });
  it('verified_in_categories: the category must be listed', () => {
    expect(
      reviewerEligible(pro, { policy: 'verified_in_categories', categories: ['architects'] }),
    ).toBe(true);
    expect(
      reviewerEligible(pro, { policy: 'verified_in_categories', categories: ['carpenters'] }),
    ).toBe(false);
  });
  it('verified_with_checked_registration (SD-09 C): registration checked by staff', () => {
    const p = { policy: 'verified_with_checked_registration' } as const;
    expect(reviewerEligible(pro, p)).toBe(true);
    expect(reviewerEligible({ ...pro, coa_checked_at: null }, p)).toBe(false);
    expect(reviewerEligible({ ...pro, coa_registration_no: null }, p)).toBe(false);
  });
});
