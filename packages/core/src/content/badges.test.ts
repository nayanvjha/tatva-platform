import { describe, expect, it } from 'vitest';
import { reviewedBadge, siteVerifiedSizesBadge, type SizesFact } from './badges';

/** D-TC-81: a badge is true only when its whole fact is present; a stored state alone is never trusted. */

describe('reviewedBadge', () => {
  it('is false without a review, and for a review not accepted or by an unverified reviewer', () => {
    expect(reviewedBadge(null)).toBe(false);
    expect(reviewedBadge({ accepted_at: null, reviewer_verified: true })).toBe(false);
    expect(
      reviewedBadge({ accepted_at: '2026-11-06T00:00:00.000Z', reviewer_verified: false }),
    ).toBe(false);
  });

  it('is true only for an accepted review by a verified reviewer', () => {
    expect(
      reviewedBadge({ accepted_at: '2026-11-06T00:00:00.000Z', reviewer_verified: true }),
    ).toBe(true);
  });
});

describe('siteVerifiedSizesBadge', () => {
  const ok = { state: 'site_verified', on_site_confirmed: true };
  const all: SizesFact = { width: ok, depth: ok, ceiling_height: ok };

  it('is false without a scene', () => {
    expect(siteVerifiedSizesBadge(null)).toBe(false);
  });

  it('is false when any dimension is estimated or calibrated', () => {
    for (const key of ['width', 'depth', 'ceiling_height'] as const) {
      for (const state of ['estimated', 'calibrated']) {
        expect(
          siteVerifiedSizesBadge({ ...all, [key]: { state, on_site_confirmed: true } }),
          `${key} ${state}`,
        ).toBe(false);
      }
    }
  });

  it('is false for site_verified without the on-site confirmation', () => {
    for (const key of ['width', 'depth', 'ceiling_height'] as const) {
      expect(siteVerifiedSizesBadge({ ...all, [key]: { state: 'site_verified' } }), key).toBe(
        false,
      );
      expect(
        siteVerifiedSizesBadge({
          ...all,
          [key]: { state: 'site_verified', on_site_confirmed: false },
        }),
        key,
      ).toBe(false);
    }
  });

  it('is true only when all three are site_verified and confirmed on site', () => {
    expect(siteVerifiedSizesBadge(all)).toBe(true);
  });
});
