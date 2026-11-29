/**
 * G-04 task 5: the honest pricing page (`docs/05_WEBSITE.md` 4.12) while payments and credits are
 * not live. Never a price, a checkout, a badge, a struck price or a countdown. The limit is read
 * from `GET /app/limits` at render time; without it the page says only that Tatva is free.
 */
export const PRICING_COPY = {
  metaTitle: 'Pricing: Tatva is free while we test it',
  metaDescription:
    'Tatva is free while we test it. Tatva AI designs have a limit per member, shown here as set today.',
  title: 'Pricing',
  free: 'Tatva is free while we test it.',
  noPlans: 'There are no paid plans yet. Nothing on Tatva asks for a payment.',
  aiOff: "Tatva AI designs aren't switched on for this test version yet.",
} as const;

/** "Tatva AI designs have a daily limit: 3 a day." or "Tatva AI designs have a limit: 5 every 7 days." */
export function limitLine(limit: { count: number; period_days: number }): string {
  if (limit.period_days === 1)
    return `Tatva AI designs have a daily limit: ${limit.count} a day for each member.`;
  return `Tatva AI designs have a limit: ${limit.count} every ${limit.period_days} days for each member.`;
}
