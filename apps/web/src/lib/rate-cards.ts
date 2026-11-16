import { RATE_DEFAULT_CITY, RateCardList } from '@tatva/contracts';
import { newestCard, todayInIndia, type RatesInput } from '@tatva/design';
import { memberFetch } from './member-api';

/**
 * DS-058 run by BF-131: the Plan Studio's rate card read. One read per page load (a module
 * cache). The server decides whether members may see rupee bands: it answers 404 unless
 * `features.plan_estimates` and `features.plan_estimates_display` are both on (the second waits for
 * the source's written permission, D-DS-071), and a 404 keeps the BF-130 rupee line. Any other
 * failure shows "Ranges could not be loaded. Quantities are still shown." The bands are worked out
 * on the device from the card (`viewBands`), so a plan kept on the device gets them too.
 */
export async function readRates(
  city: string = RATE_DEFAULT_CITY,
  fetcher?: typeof fetch,
  now: () => Date = () => new Date(),
): Promise<RatesInput> {
  const res = await memberFetch(
    `/rate-cards?city=${encodeURIComponent(city)}`,
    RateCardList,
    {},
    // undefined takes memberFetch's default (the page's fetch).
    fetcher as typeof fetch,
  );
  if (!res.ok) return res.status === 404 ? { state: 'off' } : { state: 'error' };
  const card = newestCard(res.data.data);
  return card ? { state: 'ready', card, today: todayInIndia(now()) } : { state: 'off' };
}

let cache: Promise<RatesInput> | null = null;

/** The cached read for this page load. */
export function loadRates(fetcher?: typeof fetch): Promise<RatesInput> {
  cache ??= readRates(RATE_DEFAULT_CITY, fetcher).catch(() => ({ state: 'error' }) as const);
  return cache;
}

/** Tests: forget the cached read. */
export function resetRates(): void {
  cache = null;
}
