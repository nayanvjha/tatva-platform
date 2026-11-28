import { RoomType } from './portfolio';
import { z } from './zod';

/**
 * Design Studio community, Phase 1 skeleton (29-KNOWLEDGE-BASE/03_DESIGN_STUDIO/COMMUNITY,
 * COMMUNITY_DATABASE_SCHEMA.md section 2). Enums and the status shape only: later phases append the
 * request and response shapes here. The database types arrive with the phase that first stores them;
 * these values are the contract they must match.
 */

/** What a member post is (`studio_post_kind`). `ai_concept` always carries the "Tatva AI concept" label. */
export const StudioPostKind = z.enum([
  'photo',
  'project',
  'before_after',
  'moodboard',
  'concept',
  'discussion',
  'poll',
  'ai_concept',
]);
export type StudioPostKind = z.infer<typeof StudioPostKind>;

/** A post's life (`studio_post_status`). Nobody else sees a post before `published`. */
export const StudioPostStatus = z.enum([
  'draft',
  'pending_review',
  'published',
  'hidden',
  'removed',
]);
export type StudioPostStatus = z.infer<typeof StudioPostStatus>;

/** Who may see a post (`studio_visibility`). */
export const StudioVisibility = z.enum(['public', 'followers', 'private']);
export type StudioVisibility = z.infer<typeof StudioVisibility>;

/** A credit to a professional on a member post (`credit_state`); the professional accepts it. */
export const CreditState = z.enum(['none', 'pending', 'accepted', 'declined']);
export type CreditState = z.infer<typeof CreditState>;

/** What a like points at (`studio_like_target`). */
export const StudioLikeTarget = z.enum(['design', 'post', 'comment']);
export type StudioLikeTarget = z.infer<typeof StudioLikeTarget>;

/** A comment's life (`studio_comment_status`). */
export const StudioCommentStatus = z.enum(['published', 'hidden', 'removed']);
export type StudioCommentStatus = z.infer<typeof StudioCommentStatus>;

/** An interest axis on the interests page and in "For you" (`interest_axis`). */
export const InterestAxis = z.enum([
  'room',
  'style',
  'material',
  'colour_family',
  'category',
  'maker',
]);
export type InterestAxis = z.infer<typeof InterestAxis>;

/** Where an interest came from (`interest_source`). Only `chosen` is used until OD-07 allows more. */
export const InterestSource = z.enum(['chosen', 'save', 'like', 'follow', 'search']);
export type InterestSource = z.infer<typeof InterestSource>;

/**
 * The label every image carries by content kind (community conventions): a real Tatva project, a
 * staging sample, a licensed or editorial photo, a product photo, or an AI concept.
 */
export const StudioContentLabel = z.enum([
  'sample',
  'ai_concept',
  'licensed_from',
  'photo_by',
  'product_photo',
  /** Tatva's own editorial photography in the Studio library (D-TC-48, TC3.3). */
  'tatva_editorial',
  /** A designer concept from the library (D-TC-77, TC-5b): "Concept" on the detail. */
  'concept_by',
]);
export type StudioContentLabel = z.infer<typeof StudioContentLabel>;

/**
 * A member handle (D-TC-35): 3 to 30 characters, lower-case letters and digits in groups joined by a
 * single hyphen or underscore, starting with a letter. A professional's slug fits as it is (the
 * schema's rule that a professional posting as a member keeps their slug), so hyphens are allowed;
 * dots are not. Six or more digits in a row are refused, so a handle can never carry a phone number.
 */
export const MemberHandle = z
  .string()
  .min(3)
  .max(30)
  .regex(/^[a-z][a-z0-9]*(?:[-_][a-z0-9]+)*$/)
  .refine((v) => !/\d{6,}/.test(v), {
    message: 'A handle cannot hold six or more digits in a row',
  });
export type MemberHandle = z.infer<typeof MemberHandle>;

/**
 * `GET /community/status`: the three community switches, never 404 (D-TC-31). Kept apart from
 * `GET /app/flags`, which installed builds parse strictly (DS-05).
 */
export const CommunityStatus = z
  .object({
    /** `features.community`: posts, likes, comments, follows and profiles. */
    enabled: z.boolean(),
    /** `features.studio_foryou`: the opt-in "For you" view (OD-07). */
    foryou: z.boolean(),
    /** `features.studio_web`: public web Studio pages. */
    web: z.boolean(),
  })
  .strict();
export type CommunityStatus = z.infer<typeof CommunityStatus>;

/**
 * The community screen ids registered now (COMMUNITY_UI_UX_SPECIFICATION.md), so later phases take
 * them from one place. The app's `ROUTE_SCREENS` maps a route to its id when the route is built;
 * ST-03 is already built (TC-2); ST-04, the Studio category page, is added by TC-4b (D-TC-68); ST-05,
 * Interests, by TC-6a (D-TC-95). ADM
 * ids are web console pages.
 */
export const COMMUNITY_SCREENS = {
  'ST-03': 'Studio search',
  'ST-04': 'Category page',
  'ST-05': 'Interests',
  'ST-10': 'New post',
  'ST-11': 'Member profile',
  'ST-12': 'Comments',
  'ST-13': 'Edit post',
  'ST-14': 'Post detail',
  'ST-20': 'Fits my room',
  'ADM-30': 'Library list',
  'ADM-31': 'Library asset',
  'ADM-32': 'Sources and licences',
  'ADM-33': 'Tags',
  'ADM-34': 'Community queue',
  'ADM-35': 'Studio designs and categories',
  'ADM-36': 'Studio analytics',
} as const;
export type CommunityScreenId = keyof typeof COMMUNITY_SCREENS;

// ---------------------------------------------------------------------------------------------
// Member controls (Track C Part 6a, TC-6a; D-TC-91 to D-TC-97). While `features.community` is off
// every route below answers 404 COMMUNITY_DISABLED.
// ---------------------------------------------------------------------------------------------

/** What a "Not for me" row names (`studio_hidden.item_kind`). `post` waits for Phase 7. */
export const HiddenItemKind = z.enum(['idea', 'design', 'post']);
export type HiddenItemKind = z.infer<typeof HiddenItemKind>;

/**
 * `POST` and `DELETE /studio/designs/{id}/hide`, `POST` and `DELETE /ideas/{id}/hide`: idempotent;
 * the resulting state. An item the member cannot see answers 404, as its detail does.
 */
export const HideResult = z.object({ hidden: z.boolean() }).strict();
export type HideResult = z.infer<typeof HideResult>;

/** `limits.interests` (seed 026): the most materials and colour families a member may choose. */
export const InterestsLimitsSetting = z
  .object({
    materials: z.number().int().min(0).max(20),
    colour_families: z.number().int().min(0).max(20),
  })
  .strict();
export type InterestsLimitsSetting = z.infer<typeof InterestsLimitsSetting>;

/** One active tag a member may choose on ST-05 (kind `material` or `colour_family`). */
export const InterestOption = z
  .object({ id: z.uuid(), slug: z.string().min(1).max(100), name: z.string().min(1).max(100) })
  .strict();
export type InterestOption = z.infer<typeof InterestOption>;

/**
 * `GET /me/interests` (ST-05): rooms and styles are MB-7's own storage, unchanged; materials and
 * colour families are `user_interests` rows (source `chosen`). Retired ids drop out on read.
 */
export const Interests = z
  .object({
    room_types: z.array(RoomType).max(3),
    style_ids: z.array(z.uuid()).max(3),
    material_ids: z.array(z.uuid()).max(20),
    colour_family_ids: z.array(z.uuid()).max(20),
    limits: z
      .object({
        rooms: z.number().int().min(0).max(20),
        styles: z.number().int().min(0).max(20),
        materials: z.number().int().min(0).max(20),
        colour_families: z.number().int().min(0).max(20),
      })
      .strict(),
    options: z
      .object({
        materials: z.array(InterestOption).max(200),
        colour_families: z.array(InterestOption).max(200),
      })
      .strict(),
  })
  .strict();
export type Interests = z.infer<typeof Interests>;

/**
 * `PUT /me/interests`: replaces every axis in one transaction. Over a limit is 422
 * `INTERESTS_TOO_MANY` (`details { axis, max }`); an unknown or retired id is 422
 * `INTERESTS_UNKNOWN` (`details { axis, ids }`). Empty lists clear.
 */
export const PutInterests = z
  .object({
    room_types: z.array(RoomType).max(20),
    style_ids: z.array(z.uuid()).max(20),
    material_ids: z.array(z.uuid()).max(20),
    colour_family_ids: z.array(z.uuid()).max(20),
  })
  .strict();
export type PutInterests = z.infer<typeof PutInterests>;

export const InterestAxisKey = z.enum([
  'room_types',
  'style_ids',
  'material_ids',
  'colour_family_ids',
]);
export type InterestAxisKey = z.infer<typeof InterestAxisKey>;
export const InterestsTooManyDetails = z
  .object({ axis: InterestAxisKey, max: z.number().int().min(0) })
  .strict();
export const InterestsUnknownDetails = z
  .object({ axis: InterestAxisKey, ids: z.array(z.uuid()).min(1).max(20) })
  .strict();
