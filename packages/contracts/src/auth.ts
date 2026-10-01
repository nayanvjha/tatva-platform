import { z } from './zod';

const isoInstant = z.iso.datetime({ offset: false });

/**
 * POST /auth/otp/request (08 §2.1). Native amendment (MVP-D-114): unchanged.
 * `purpose = step_up` arrives with account deletion in P3; until then only sign_in exists.
 */
export const OtpRequest = z
  .object({
    phone: z.string().min(10).max(20),
    purpose: z.literal('sign_in').optional(),
  })
  .strict();
export type OtpRequest = z.infer<typeof OtpRequest>;

export const OtpRequestAccepted = z
  .object({ resend_after_s: z.number().int(), expires_in_s: z.number().int() })
  .strict();
export type OtpRequestAccepted = z.infer<typeof OtpRequestAccepted>;

export const ClientPlatform = z.enum(['android', 'ios', 'web']);
export type ClientPlatform = z.infer<typeof ClientPlatform>;

/**
 * POST /auth/otp/verify. Native amendment (MVP-D-114, recorded in CHANGELOG 0.2.0):
 * `client.platform` accepts android and ios, and the response carries the opaque session
 * token for the device keychain instead of a cookie.
 */
export const OtpVerify = z
  .object({
    phone: z.string().min(10).max(20),
    code: z.string().regex(/^\d{6}$/),
    client: z
      .object({
        platform: ClientPlatform.optional(),
        app_version: z.string().max(40).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();
export type OtpVerify = z.infer<typeof OtpVerify>;

export const UserRole = z.enum(['homeowner', 'professional']);
export type UserRole = z.infer<typeof UserRole>;

export const UserStatus = z.enum([
  'pending_consent',
  'active',
  'suspended',
  'deletion_pending',
  'deleted',
]);
export type UserStatus = z.infer<typeof UserStatus>;

/** GET /me (08 §2.2). Fields of features not built yet are present and null or false. */
export const Me = z
  .object({
    id: z.uuid(),
    name: z.string().nullable(),
    phone_last2: z.string().length(2),
    email: z.string().nullable(),
    email_verified: z.boolean(),
    email_pending: z.boolean(),
    locale: z.string(),
    roles: z.array(UserRole),
    active_role: UserRole.nullable(),
    status: UserStatus,
    push_quiet_hours: z.boolean(),
    contact_warning_seen: z.boolean(),
    consent: z
      .object({
        required: z.boolean(),
        reason: z.enum(['first_consent', 'material_change']).nullable(),
        notice_ids: z.array(z.uuid()),
      })
      .strict(),
    onboarding: z
      .object({
        name_done: z.boolean(),
        role_done: z.boolean(),
        homeowner_done: z.boolean().nullable(),
        professional_step: z.string().nullable(),
        professional_done: z.boolean().nullable(),
      })
      .strict(),
    suspension: z.object({ reason_code: z.string(), since: isoInstant }).strict().nullable(),
    deletion: z
      .object({
        request_id: z.uuid(),
        status: z.string(),
        requested_at: isoInstant,
        execute_after: isoInstant.nullable(),
      })
      .strict()
      .nullable(),
    professional: z
      .object({ id: z.uuid(), slug: z.string(), verification_status: z.string() })
      .strict()
      .nullable(),
    created_at: isoInstant,
  })
  .strict();
export type Me = z.infer<typeof Me>;

export const NextStep = z.enum(['consent', 'name', 'role', 'home', 'suspended', 'restore']);
export type NextStep = z.infer<typeof NextStep>;

export const SessionGrant = z
  .object({ token: z.string().min(40), expires_at: isoInstant })
  .strict();

export const OtpVerifyResult = z
  .object({ user: Me, is_new: z.boolean(), next: NextStep, session: SessionGrant })
  .strict();
export type OtpVerifyResult = z.infer<typeof OtpVerifyResult>;
