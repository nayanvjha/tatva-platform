import { z } from './zod';

const isoInstant = z.iso.datetime({ offset: false });

/**
 * POST /auth/otp/request (08 §2.1, §1.4). Sign-in carries the phone; a step-up request carries no
 * phone (the server uses the account's number) and needs a session. Only the `deletion_request`
 * action exists in P3; `data_export_download` arrives with the data export (SC-25).
 */
export const OtpSignInRequest = z
  .object({
    phone: z.string().min(10).max(20),
    purpose: z.literal('sign_in').optional(),
  })
  .strict();
export type OtpSignInRequest = z.infer<typeof OtpSignInRequest>;
export const StepUpAction = z.enum(['deletion_request']);
export type StepUpAction = z.infer<typeof StepUpAction>;
export const OtpStepUpRequest = z
  .object({ purpose: z.literal('step_up'), step_up_action: StepUpAction })
  .strict();
export const OtpRequest = z.union([OtpSignInRequest, OtpStepUpRequest]);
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
    /**
     * The app's analytics anonymous id (P15 7.9, D-P15-13): its `held` guest events from the last
     * 30 days become this member's. An id already linked to someone else is ignored.
     */
    anonymous_id: z.uuid().optional(),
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
    /**
     * The account hold, reported while `status` is suspended and also while a deletion is
     * pending for a suspended account (A-17 "Deletion also scheduled"; `next` is then
     * `suspended`). `since` is when the hold started (A-17 "This started on ...").
     */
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

/** Letters (any script), combining marks and single spaces; 2 to 60 characters (REQ-AUTH-009). */
export const PersonName = z
  .string()
  .min(2)
  .max(60)
  .regex(/^\p{L}[\p{L}\p{M}]*( [\p{L}\p{M}]+)*$/u, 'letters_and_spaces_only');

/** PATCH /me (08 §2.2). Email is not accepted here; Hindi arrives only if SC-32 ships. */
export const UpdateMe = z
  .object({
    name: PersonName.optional(),
    locale: z.literal('en-IN').optional(),
    contact_warning_seen: z.literal(true).optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'at_least_one_field');
export type UpdateMe = z.infer<typeof UpdateMe>;

/** PATCH /me/roles. */
export const AddRole = z.object({ add: UserRole }).strict();
export type AddRole = z.infer<typeof AddRole>;

/**
 * Response of PATCH /me/roles. Native amendment (MVP-D-114): the session is rotated, and the new
 * bearer token travels in the body because the app has no cookie.
 */
export const RoleAddResult = z.object({ user: Me, session: SessionGrant }).strict();
export type RoleAddResult = z.infer<typeof RoleAddResult>;

/** PATCH /me/active-role. */
export const SwitchRole = z.object({ role: UserRole }).strict();
export type SwitchRole = z.infer<typeof SwitchRole>;

/**
 * DS-008 (0.95.0, SD-01 option B, D-DS rows in the decision log): member sign-in on the web for
 * the Plan Studio only. The browser holds the session in an httpOnly cookie, never in script.
 * Every state-changing request made with that cookie sends the CSRF cookie's value back in the
 * `x-tatva-csrf` header (double submit) from an allowed origin.
 */
export const MEMBER_SESSION_COOKIE = '__Host-tatva_member';
export const CSRF_COOKIE = '__Host-tatva_csrf';
export const CSRF_HEADER = 'x-tatva-csrf';

/** POST /auth/web/verify: the phone app's `OtpVerify` without `client` (the platform is `web`). */
export const WebVerify = z
  .object({
    phone: z.string().min(10).max(20),
    code: z.string().regex(/^\d{6}$/),
    anonymous_id: z.uuid().optional(),
  })
  .strict();
export type WebVerify = z.infer<typeof WebVerify>;

/** The web sign-in answer: as `OtpVerifyResult`, but the token is only ever in `Set-Cookie`. */
export const WebSignInResult = z
  .object({
    user: Me,
    is_new: z.boolean(),
    next: NextStep,
    session: z.object({ expires_at: isoInstant }).strict(),
  })
  .strict();
export type WebSignInResult = z.infer<typeof WebSignInResult>;

/**
 * G-04 (0.144.0): `PATCH /me/roles` answered to the web session cookie. Adding a role rotates the
 * session; the browser gets the new session as cookies, so the token never reaches script (as
 * `WebSignInResult`). Bearer callers (the phone) keep `RoleAddResult`.
 */
export const WebRoleAddResult = z
  .object({ user: Me, session: z.object({ expires_at: isoInstant }).strict() })
  .strict();
export type WebRoleAddResult = z.infer<typeof WebRoleAddResult>;

/** One live session of the member (GET /auth/sessions). Never the IP or the token. */
export const MemberSession = z
  .object({
    id: z.uuid(),
    platform: ClientPlatform,
    /** Worked out from the user agent on the server, for example "Chrome on Mac". */
    device_label: z.string().max(60),
    created_at: isoInstant,
    last_seen_at: isoInstant.nullable(),
    /** True for the session that made this request. */
    current: z.boolean(),
  })
  .strict();
export type MemberSession = z.infer<typeof MemberSession>;

export const MemberSessionList = z.object({ items: z.array(MemberSession).max(50) }).strict();
export type MemberSessionList = z.infer<typeof MemberSessionList>;

/** GET /auth/web/status: whether web sign-in is on here (the page offers account saving only then). */
export const WebSignInStatus = z.object({ enabled: z.boolean() }).strict();
export type WebSignInStatus = z.infer<typeof WebSignInStatus>;
