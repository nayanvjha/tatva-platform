import { Idea, IdeaList, IdeasQuery } from './ideas';
import { StudioDesign } from './studio';
import { z } from './zod';

/**
 * The one Canvas feed (Track C Part 2, D-TC-01, D-TC-09 to D-TC-11). Ideas and curated Studio
 * designs in one scroll: the Ideas feed's photos, in its published order, with a published design
 * standing in place of its own photo, so no photo appears twice. `GET /ideas` and its shapes are
 * unchanged for installed builds (D-FO-06); this route is new and answers 404 unless both
 * `features.canvas` and `features.studio` are on.
 */

const slug = z
  .string()
  .min(1)
  .max(100)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);

/** GET /canvas/feed: the `GET /ideas` filters plus a Studio category (D-TC-11). */
export const CanvasFeedQuery = IdeasQuery.extend({
  /** Only photos with a published design in this active Studio category. */
  studio_category: slug.optional(),
}).strict();
export type CanvasFeedQuery = z.infer<typeof CanvasFeedQuery>;

/** One tile: a plain idea, or a curated design over its idea. */
export const CanvasFeedItem = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('idea'), idea: Idea }).strict(),
  z.object({ kind: z.literal('design'), design: StudioDesign }).strict(),
]);
export type CanvasFeedItem = z.infer<typeof CanvasFeedItem>;

/** A page of the one feed; `meta` is the Ideas feed's own (thin supply, styles, preferences). */
export const CanvasFeedList = z
  .object({
    data: z.array(CanvasFeedItem),
    next_cursor: z.string().nullable(),
    meta: IdeaList.shape.meta,
  })
  .strict();
export type CanvasFeedList = z.infer<typeof CanvasFeedList>;
