import { z } from './zod';

const isoInstant = z.iso.datetime({ offset: false });

/** Staff realm (08 part B §4.2). */
export const StaffRole = z.enum(['ops', 'support', 'super_admin']);
export type StaffRole = z.infer<typeof StaffRole>;

export const AdminLogin = z
  .object({
    email: z.string().trim().toLowerCase().email().max(254),
    password: z.string().min(1).max(256),
  })
  .strict();
export type AdminLogin = z.infer<typeof AdminLogin>;

export const AdminChallenge = z
  .object({
    needs_2fa: z.literal(true),
    challenge_id: z.uuid(),
    enrolment_required: z.boolean(),
    challenge_expires_at: isoInstant,
  })
  .strict();
export type AdminChallenge = z.infer<typeof AdminChallenge>;

export const AdminCode = z
  .object({ challenge_id: z.uuid(), code: z.string().regex(/^\d{6}$/) })
  .strict();
export type AdminCode = z.infer<typeof AdminCode>;

export const AdminEnrolStart = z.object({ challenge_id: z.uuid() }).strict();
export type AdminEnrolStart = z.infer<typeof AdminEnrolStart>;

export const AdminEnrolment = z
  .object({
    otpauth_uri: z.string(),
    secret_base32: z.string(),
    issuer: z.string(),
    account_label: z.string(),
  })
  .strict();
export type AdminEnrolment = z.infer<typeof AdminEnrolment>;

/** At least 12 characters (08 §4.1.3); the common-password check is applied server-side. */
export const StaffPassword = z.string().min(12, 'password_policy').max(256);

export const AdminPasswordSet = z
  .object({ token: z.string().min(20).max(200), password: StaffPassword })
  .strict();
export type AdminPasswordSet = z.infer<typeof AdminPasswordSet>;

export const AdminMe = z
  .object({
    id: z.uuid(),
    name: z.string(),
    email: z.string(),
    role: StaffRole,
    status: z.enum(['invited', 'active', 'disabled']),
    totp_enrolled: z.boolean(),
    session_expires_at: isoInstant,
    idle_expires_at: isoInstant,
    active_grants: z.array(
      z.object({
        id: z.uuid(),
        scope: z.string(),
        target_id: z.uuid().nullable(),
        expires_at: isoInstant,
      }),
    ),
  })
  .strict();
export type AdminMe = z.infer<typeof AdminMe>;

export const ADMIN_SESSION_COOKIE = '__Host-tatva_admin';
