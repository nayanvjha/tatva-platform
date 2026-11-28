import { z } from './zod';

/**
 * G-04 (0.138.0): the editorial public website (`docs/05_WEBSITE.md`). Fixed keys for its pages,
 * sections and calls to action (the `site_*` events carry only these, never an address), the list
 * of pages the `pages` and `guides` sitemaps may name, and the public AI limits read the pricing
 * page shows (`GET /app/limits`).
 */

export const SITE_PAGE_KEYS = [
  'home',
  'product',
  'studio',
  'ai',
  'professionals',
  'pricing',
  'search',
  'welcome',
] as const;
export type SitePageKey = (typeof SITE_PAGE_KEYS)[number];

export const SITE_SECTION_KEYS = [
  'scene',
  'headline',
  'compare',
  'choices',
  'collections',
  'tour',
  'professionals',
  'trust',
  'journey',
  'capabilities',
  'pricing',
  'results',
] as const;
export type SiteSectionKey = (typeof SITE_SECTION_KEYS)[number];

export const SITE_CTA_IDS = [
  'start_designing',
  'try_studio',
  'plan_house',
  'find_ideas',
  'find_products',
  'find_professional',
  'create_pro_profile',
  'read_help',
  'see_pricing',
  'sign_in',
  'search',
] as const;
export type SiteCtaId = (typeof SITE_CTA_IDS)[number];

/** Which switch a page needs: none, or the editorial website switch (`features.site_editorial`). */
export type SitePageGate = 'none' | 'site_editorial';

export interface SitePage {
  path: string;
  kind: 'pages' | 'guides';
  gate: SitePageGate;
  /** The date this page's words last changed (YYYY-MM-DD). Edited with the copy, by hand. */
  updated: string;
}

/**
 * Indexable public pages that are not database rows. `/search` and `/welcome/*` are never indexed,
 * so they are not here. `/canvas` joins only when `features.canvas_web` exists (G-13).
 */
export const SITE_PAGES: readonly SitePage[] = [
  { path: '/', kind: 'pages', gate: 'none', updated: '2026-11-24' },
  { path: '/product', kind: 'pages', gate: 'site_editorial', updated: '2026-11-24' },
  { path: '/studio', kind: 'pages', gate: 'site_editorial', updated: '2026-11-24' },
  { path: '/ai', kind: 'pages', gate: 'site_editorial', updated: '2026-11-24' },
  { path: '/pricing', kind: 'pages', gate: 'site_editorial', updated: '2026-11-24' },
  { path: '/professionals', kind: 'pages', gate: 'none', updated: '2026-11-24' },
  { path: '/help', kind: 'guides', gate: 'none', updated: '2026-11-24' },
];

/** The sitemap entries for one of the two static kinds, given whether the editorial site is on. */
export function sitePageEntries(
  kind: 'pages' | 'guides',
  editorialOn: boolean,
): { path: string; lastmod: string }[] {
  return SITE_PAGES.filter((p) => p.kind === kind && (p.gate === 'none' || editorialOn)).map(
    (p) => ({ path: p.path, lastmod: `${p.updated}T00:00:00.000Z` }),
  );
}

/** One member limit on an AI capability, as stored in `ai.limits` (runs per member per period). */
export const AppLimit = z
  .object({
    count: z.number().int().min(0),
    period_days: z.number().int().min(1).max(366),
  })
  .strict();
export type AppLimit = z.infer<typeof AppLimit>;

/**
 * `GET /app/limits` (G-04): the public, non-personal AI limits the pricing page states, read from
 * the `ai.limits` setting at request time so no number is typed into a page. `ai_designs` is the
 * room redesign limit ("Tatva AI designs"); null when no limit row exists.
 */
export const AppLimits = z
  .object({
    ai_designs: AppLimit.nullable(),
    room_analysis: AppLimit.nullable(),
  })
  .strict();
export type AppLimits = z.infer<typeof AppLimits>;
