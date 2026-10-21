/**
 * Pure discovery rules (P8-PLAN §3). No database, no clock. The listing rule has an SQL twin in
 * `@tatva/db` (`categoryListedSql`); `apps/api/test/category-listed.test.ts` runs both over the
 * same fixtures.
 */

/** What the listing rule needs to know about a category. */
export interface CategoryListingFacts {
  status: 'draft' | 'active' | 'inactive';
  /** Publicly visible professionals holding the category, as primary or additional category. */
  publicProfessionals: number;
}

/**
 * A category is listed publicly (D-P8-07, MVP-D-085): active and held by at least `minPublic`
 * publicly visible professionals. It never changes whether a professional is visible.
 * Mirrors `categoryListedSql`.
 */
export function categoryListed(c: CategoryListingFacts, minPublic: number): boolean {
  return c.status === 'active' && c.publicProfessionals >= minPublic;
}
