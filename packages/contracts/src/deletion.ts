import { Me, SessionGrant } from './auth';
import { z } from './zod';

const isoInstant = z.iso.datetime({ offset: false });

/**
 * GET /me/deletion-preview (08 §2.2, REQ-DEL-001). Counts of features that are not built yet
 * (conversations, consultations, portfolio) are 0 because those tables do not exist yet.
 */
export const DeletionPreview = z
  .object({
    grace_days: z.number().int().positive(),
    execute_after_if_requested_now: isoInstant,
    open_conversations: z.number().int().nonnegative(),
    upcoming_consultations: z.number().int().nonnegative(),
    requested_consultations: z.number().int().nonnegative(),
    is_professional: z.boolean(),
    published_projects: z.number().int().nonnegative(),
    has_verified_email: z.boolean(),
  })
  .strict();
export type DeletionPreview = z.infer<typeof DeletionPreview>;

/** POST /me/deletion-request body: the step-up code (08 §1.4). */
export const DeletionRequestCreate = z.object({ otp_code: z.string().regex(/^\d{6}$/) }).strict();
export type DeletionRequestCreate = z.infer<typeof DeletionRequestCreate>;

/** POST /me/deletion-request response (201). Every session is revoked by this call. */
export const DeletionRequest = z
  .object({
    request_id: z.uuid(),
    status: z.literal('pending'),
    requested_at: isoInstant,
    execute_after: isoInstant,
  })
  .strict();
export type DeletionRequest = z.infer<typeof DeletionRequest>;

/**
 * DELETE /me/deletion-request response. Native amendment (MVP-D-114): 08 answers 204 with a
 * rotated cookie; the app has no cookie, so the rotated bearer session travels in a 200 body.
 */
export const DeletionRestoreResult = z.object({ user: Me, session: SessionGrant }).strict();
export type DeletionRestoreResult = z.infer<typeof DeletionRestoreResult>;
