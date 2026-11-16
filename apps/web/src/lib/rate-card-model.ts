import type { AdminRateCard, RateCardItem } from '@tatva/contracts';
import { BOQ_CATEGORY_LABEL, QUOTATION_UNIT_LABEL } from '@tatva/contracts';
import { rupees, shortDate } from '@tatva/design';

/**
 * DS-058 console words and paths (BF-131; SD-12 B, staged). Staff enter a dated public works
 * schedule as a draft card; a different staff member publishes it; a published card is never
 * edited, only withdrawn. Members see no rupee figure until the source's written permission is
 * recorded and `features.plan_estimates_display` is switched on (D-DS-071).
 */
export const RATE_CARDS_PATH = '/studio/rate-cards';
export const RATE_CARD_NEW_PATH = `${RATE_CARDS_PATH}/new`;
export const rateCardPath = (id: string) => `${RATE_CARDS_PATH}/${id}`;

export const RATE_CARD_COPY = {
  title: 'Rate cards',
  enter: 'Enter a rate card',
  members:
    'Members see no rupee figure until the rate source has given written permission and the display switch is on.',
  twoPerson: 'A second staff member publishes a card. You entered this one.',
  publish: 'Publish',
  withdraw: 'Withdraw',
  publishBody:
    'Once published the card is never edited. A correction is a new card. Members see it only when the display switch is on.',
  withdrawBody: 'Estimates stop using this card at once. It stays here for the record.',
  stale: 'This rate list is due to be checked again.',
  save: 'Save as draft',
  saving: 'Saving',
  readOnly: 'Operations and Super admins enter and publish rate cards. You can read them.',
} as const;

export const STATUS_LABEL: Record<AdminRateCard['status'], string> = {
  draft: 'Draft',
  published: 'Published',
  withdrawn: 'Withdrawn',
};

const BAND_LABEL: Record<NonNullable<RateCardItem['budget_band']>, string> = {
  budget_friendly: 'Budget-friendly',
  balanced: 'Balanced',
  premium: 'Premium',
};

/** "₹100 to ₹150 per sq m" (staff screens only). */
export function itemRange(i: Pick<RateCardItem, 'low_paise' | 'high_paise' | 'unit'>): string {
  return `${rupees(i.low_paise)} to ${rupees(i.high_paise)} per ${QUOTATION_UNIT_LABEL[i.unit]}`;
}

export function itemTrade(i: Pick<RateCardItem, 'category'>): string {
  return BOQ_CATEGORY_LABEL[i.category];
}

export function itemBudget(i: Pick<RateCardItem, 'budget_band'>): string {
  return i.budget_band ? BAND_LABEL[i.budget_band] : 'All budgets';
}

/** "Haryana schedule, Gurugram, from 1 Apr 2026" */
export function cardLine(c: Pick<AdminRateCard, 'source_name' | 'city_name' | 'effective_date'>) {
  return `${c.source_name}, ${c.city_name}, from ${shortDate(c.effective_date)}`;
}

/** Why Publish is not offered, or null when this staff member may publish. */
export function publishBlock(
  c: Pick<AdminRateCard, 'status' | 'entered_by'>,
  me: { email: string; role: string },
): string | null {
  if (me.role === 'support') return RATE_CARD_COPY.readOnly;
  if (c.status !== 'draft') return null;
  return c.entered_by === me.email ? RATE_CARD_COPY.twoPerson : null;
}
