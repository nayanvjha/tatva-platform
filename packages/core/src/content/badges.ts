/**
 * Fact badges on a Studio design (Track C Part 5, TC-5b; D-TC-81; TC5-PLAN.md section 4.2). A badge
 * shows only when its fact is present and complete: a predicate never trusts a stored state alone.
 * No Studio design links to a review or a design scene today, so the service passes `null` for both
 * and both badges are false. The scene types are structural because `@tatva/core` has no
 * dependencies (it never imports `@tatva/design`).
 */

/** An accepted professional review of a design version. */
export interface ReviewFact {
  accepted_at: string | null;
  reviewer_verified: boolean;
}

/** "Reviewed": true only for a review that was accepted and whose reviewer is verified. */
export function reviewedBadge(r: ReviewFact | null): boolean {
  return r !== null && r.accepted_at !== null && r.reviewer_verified === true;
}

/** One room dimension as the design scene stores it (`estimated`, `calibrated`, `site_verified`). */
export interface DimensionFact {
  state: string;
  on_site_confirmed?: boolean;
}

/** The room's width, depth and ceiling height. */
export interface SizesFact {
  width: DimensionFact;
  depth: DimensionFact;
  ceiling_height: DimensionFact;
}

const siteVerified = (d: DimensionFact | null | undefined): boolean =>
  d !== null && d !== undefined && d.state === 'site_verified' && d.on_site_confirmed === true;

/**
 * "Site-verified sizes": true only when width, depth and ceiling height are each `site_verified`
 * and each carries the on-site confirmation (D-TB-03).
 */
export function siteVerifiedSizesBadge(s: SizesFact | null): boolean {
  return (
    s !== null && siteVerified(s.width) && siteVerified(s.depth) && siteVerified(s.ceiling_height)
  );
}
