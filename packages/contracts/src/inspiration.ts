import { z } from 'zod';
import { Idea } from './ideas';

/**
 * EC-007 inspiration engine (home design ecosystem Prompt 007). Three optional tags on portfolio
 * projects and library items, a member's recently viewed Ideas, and Trending. Tags are words only
 * (no rupee or square-metre figures), and an untagged item never matches a tag filter (spec 12.2).
 */
export const InspirationHomeType = z.enum([
  '1bhk',
  '2bhk',
  '3bhk',
  '4bhk_plus',
  'independent_house',
  'villa',
]);
export type InspirationHomeType = z.infer<typeof InspirationHomeType>;

export const InspirationBudgetBand = z.enum(['essential', 'comfort', 'premium', 'luxury']);
export type InspirationBudgetBand = z.infer<typeof InspirationBudgetBand>;

export const InspirationRoomSize = z.enum(['compact', 'medium', 'spacious']);
export type InspirationRoomSize = z.infer<typeof InspirationRoomSize>;

/** Plain labels, one copy for the app, the web and the console. */
export const INSPIRATION_LABEL = {
  home_type: {
    '1bhk': '1BHK',
    '2bhk': '2BHK',
    '3bhk': '3BHK',
    '4bhk_plus': '4BHK or more',
    independent_house: 'Independent house',
    villa: 'Villa',
  } satisfies Record<InspirationHomeType, string>,
  budget: {
    essential: 'Essential',
    comfort: 'Comfort',
    premium: 'Premium',
    luxury: 'Luxury',
  } satisfies Record<InspirationBudgetBand, string>,
  room_size: {
    compact: 'Compact room',
    medium: 'Medium room',
    spacious: 'Spacious room',
  } satisfies Record<InspirationRoomSize, string>,
} as const;

/** The three tags of one project or library item; null means not tagged. */
export const InspirationBands = z
  .object({
    home_type: InspirationHomeType.nullable(),
    budget: InspirationBudgetBand.nullable(),
    room_size: InspirationRoomSize.nullable(),
  })
  .strict();
export type InspirationBands = z.infer<typeof InspirationBands>;

/** A change to the tags: each key optional, null clears it. */
export const InspirationBandsPatch = InspirationBands.partial()
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'at_least_one_field');
export type InspirationBandsPatch = z.infer<typeof InspirationBandsPatch>;

/** GET /ideas/recently-viewed: the member's own, newest first; only Ideas still visible to them. */
export const RecentIdeas = z.object({ data: z.array(Idea) }).strict();
export type RecentIdeas = z.infer<typeof RecentIdeas>;

/**
 * GET /ideas/trending: Ideas the most different people saved to a board or opened in the window.
 * Only Ideas reached by at least `min_people` appear; with too few, the list is empty, never padded.
 * No count is shown (people, not numbers).
 */
export const TrendingIdeas = z
  .object({ data: z.array(Idea), window_days: z.number().int().min(1) })
  .strict();
export type TrendingIdeas = z.infer<typeof TrendingIdeas>;

/** `settings.ideas.trending` (seed 040): window, floor and size. PROPOSED values. */
export const IdeasTrendingSetting = z
  .object({
    window_days: z.number().int().min(1).max(90),
    min_people: z.number().int().min(2).max(1000),
    limit: z.number().int().min(1).max(40),
  })
  .strict();
export type IdeasTrendingSetting = z.infer<typeof IdeasTrendingSetting>;

/** Recently viewed keeps this many per member (older views are removed). */
export const RECENTLY_VIEWED_KEEP = 50;
/** Recently viewed returns at most this many. */
export const RECENTLY_VIEWED_SHOW = 20;
