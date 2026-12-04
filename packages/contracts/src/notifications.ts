import { z } from './zod';

const isoInstant = z.iso.datetime({ offset: false });

export const NotificationGroup = z.enum([
  'security',
  'account',
  'messages',
  'consultations',
  'verification',
  'safety',
  'updates',
  'ops',
]);
export type NotificationGroup = z.infer<typeof NotificationGroup>;

/** One in-app row (08 §2.14 GET /notifications). */
export const Notification = z
  .object({
    id: z.uuid(),
    event_code: z.string().regex(/^NTF-\d{2}$/),
    event_group: NotificationGroup,
    title: z.string(),
    body: z.string().nullable(),
    deep_link: z.string().nullable(),
    entity_type: z.string().nullable(),
    entity_id: z.uuid().nullable(),
    read_at: isoInstant.nullable(),
    created_at: isoInstant,
    /** The target no longer exists or the viewer lost access; the client says so. */
    stale: z.boolean(),
  })
  .strict();
export type Notification = z.infer<typeof Notification>;

export const NotificationsQuery = z
  .object({
    cursor: z.string().max(200).optional(),
    limit: z.coerce.number().int().min(1).max(50).optional(),
  })
  .strict();
export type NotificationsQuery = z.infer<typeof NotificationsQuery>;

export const NotificationList = z
  .object({
    data: z.array(Notification),
    next_cursor: z.string().nullable(),
    unread_count: z.number().int().nonnegative(),
  })
  .strict();
export type NotificationList = z.infer<typeof NotificationList>;

/** POST /notifications/read: exactly one of `ids` or `all`. */
export const MarkNotificationsRead = z.union([
  z.object({ ids: z.array(z.uuid()).min(1).max(100) }).strict(),
  z.object({ all: z.literal(true) }).strict(),
]);
export type MarkNotificationsRead = z.infer<typeof MarkNotificationsRead>;

// ---------------------------------------------------------------------------------------------
// P11: devices, preferences, badges and the push payload (P11-PLAN §5; MVP-D-115). Android and
// iPhone alike: every installation registers on every launch, with or without a token (D-P11-22).

export const DevicePlatform = z.enum(['android', 'ios']);
export type DevicePlatform = z.infer<typeof DevicePlatform>;

export const PushPermission = z.enum(['granted', 'denied', 'undetermined', 'provisional']);
export type PushPermission = z.infer<typeof PushPermission>;

/** An Expo push token (FCM on Android, APNs on iPhone underneath). Never logged or returned. */
export const ExpoPushToken = z.string().regex(/^(Exponent|Expo)PushToken\[[^\]]{1,200}\]$/);

/** `POST /me/devices` (contract addition, DS line 431). */
export const RegisterDevice = z
  .object({
    installation_id: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/),
    platform: DevicePlatform,
    push_token: ExpoPushToken.nullable(),
    os_permission: PushPermission,
    app_version: z.string().regex(/^[0-9]{1,4}(\.[0-9]{1,4}){0,3}$/),
    build_number: z.string().max(32).nullable(),
    os_version: z.string().max(32).nullable(),
    locale: z.string().max(35).nullable(),
  })
  .strict();
export type RegisterDevice = z.infer<typeof RegisterDevice>;

/** A device as the member sees it: never the token, only whether one is held. */
export const Device = z
  .object({
    id: z.uuid(),
    platform: DevicePlatform,
    has_push_token: z.boolean(),
    os_permission: PushPermission,
    app_version: z.string(),
    last_seen_at: isoInstant,
  })
  .strict();
export type Device = z.infer<typeof Device>;

/** `GET /me/devices` (P11 6.8): the caller's installations, newest first; never a token. */
export const DeviceList = z.object({ data: z.array(Device) }).strict();
export type DeviceList = z.infer<typeof DeviceList>;

/**
 * The channels a member chooses per group: push, email once an email provider is on (W4.05), and
 * SMS for the few critical codes once SMS notices are on (W4.06).
 */
export const PreferenceChannel = z.enum(['push', 'email', 'sms']);
export type PreferenceChannel = z.infer<typeof PreferenceChannel>;

/** One group row of A-19 (C-5, D-P11-06): only `messages` can be turned off. */
export const PreferenceGroup = z
  .object({
    group: z.enum(['messages', 'security', 'account', 'verification', 'safety']),
    channel: PreferenceChannel,
    enabled: z.boolean(),
    locked: z.boolean(),
  })
  .strict();
export type PreferenceGroup = z.infer<typeof PreferenceGroup>;

/**
 * The member's own email for notices (W4.05): `none` (no address), `pending` (a code was mailed and
 * still works), `expired` (not verified and no live code: send a new one), `verified`, or `problem`
 * (mail to it bounced, so nothing is sent until it is verified again). Only ever the caller's own.
 */
export const EmailStatus = z.enum(['none', 'pending', 'expired', 'verified', 'problem']);
export type EmailStatus = z.infer<typeof EmailStatus>;
export const NoticeEmail = z
  .object({
    address: z.string().max(254).nullable(),
    status: EmailStatus,
  })
  .strict();
export type NoticeEmail = z.infer<typeof NoticeEmail>;

/** W4.06: the account phone SMS notices go to, never more than its last four digits. */
export const SmsTarget = z.object({ phone_last4: z.string().regex(/^\d{4}$/) }).strict();
export type SmsTarget = z.infer<typeof SmsTarget>;

/**
 * `GET /me/notification-preferences` (08 line 845). The email fields come only when the caller asks
 * with `channels=email` (W4.05), so an installed build that parses this strictly still gets exactly
 * the push-only answer it knows. `email` is null when email notices are off for the whole service
 * (no provider, D-RM-10), and the app then draws no email rows.
 */
export const NotificationPreferences = z
  .object({
    groups: z.array(PreferenceGroup),
    /** Any of the member's devices can receive a push. */
    push_available: z.boolean(),
    /** The asking installation's own state, when it named itself. */
    device: z
      .object({ os_permission: PushPermission, has_push_token: z.boolean() })
      .strict()
      .nullable(),
    /** W4.05: a verified address that notices can go to (only with `channels=email`). */
    email_available: z.boolean().optional(),
    /** W4.05: the address and its state; null while email notices are off (only with `channels=email`). */
    email: NoticeEmail.nullable().optional(),
    /**
     * W4.06: SMS notices can reach this person (SMS notices on and an account phone; only when
     * `channels` names `sms`).
     */
    sms_available: z.boolean().optional(),
    /**
     * W4.06: where SMS goes, as the last four digits of the account phone only; null while SMS
     * notices are off for the whole service (no provider, D-RM-10), and the app then draws no SMS rows.
     */
    sms: SmsTarget.nullable().optional(),
  })
  .strict();
export type NotificationPreferences = z.infer<typeof NotificationPreferences>;

export const PreferencesQuery = z
  .object({
    installation_id: z
      .string()
      .regex(/^[A-Za-z0-9_-]{8,64}$/)
      .optional(),
    /**
     * Also answer the rows and state of these channels: `email` (W4.05), `sms` (W4.06) or both. An
     * installed build that sends `email` keeps getting exactly the answer it knows (no SMS field).
     */
    channels: z.enum(['email', 'sms', 'email,sms']).optional(),
  })
  .strict();
export type PreferencesQuery = z.infer<typeof PreferencesQuery>;

/**
 * `PUT /me/notification-preferences` (08 line 865): locked groups answer 422. `channel` defaults to
 * push, so an installed build that never sends it keeps working (W4.05).
 */
export const UpdatePreferences = z
  .object({
    groups: z
      .array(
        z
          .object({
            group: NotificationGroup,
            channel: PreferenceChannel.optional(),
            enabled: z.boolean(),
          })
          .strict(),
      )
      .min(1)
      .max(8),
  })
  .strict();
export type UpdatePreferences = z.infer<typeof UpdatePreferences>;

/** `PUT /me/email` (W4.05): set the address notices go to and mail it a code (202). */
export const SetNoticeEmail = z
  .object({ email: z.string().trim().toLowerCase().email().max(254) })
  .strict();
export type SetNoticeEmail = z.infer<typeof SetNoticeEmail>;

/**
 * `notifications.channels` (seed 115, W4.05): per channel, the staff narrowing of the code list
 * (null = the whole list in `@tatva/core`; a list only narrows), the send delay and the code life.
 * The times are estimates (D-S2-4505, D-S2-4605). W4.06 adds `sms` (seed 116).
 */
export const NoticeChannelsSetting = z
  .object({
    email: z
      .object({
        codes: z
          .array(z.string().regex(/^NTF-\d{2}$/))
          .max(100)
          .nullable(),
        send_delay_min: z.number().int().min(0).max(1440),
        verify_token_hours: z.number().int().min(1).max(168),
      })
      .strict(),
    sms: z
      .object({
        codes: z
          .array(z.string().regex(/^NTF-\d{2}$/))
          .max(100)
          .nullable(),
        send_delay_min: z.number().int().min(0).max(1440),
      })
      .strict()
      .optional(),
  })
  .passthrough();
export type NoticeChannelsSetting = z.infer<typeof NoticeChannelsSetting>;

/** `POST /me/email/verify` (W4.05): the code from the mail, typed or from the link. */
export const VerifyNoticeEmail = z.object({ token: z.string().min(1).max(32) }).strict();
export type VerifyNoticeEmail = z.infer<typeof VerifyNoticeEmail>;

/** `GET /me/badges` (08 line 827, D-P11-11). */
export const Badges = z
  .object({
    notifications: z.number().int().nonnegative(),
    messages: z.number().int().nonnegative(),
    conversations_with_unread: z.number().int().nonnegative(),
  })
  .strict();
export type Badges = z.infer<typeof Badges>;

/**
 * The `data` part of every push, version 1 (D-P11-24): the notice id, its code and the deep link.
 * Readers take what they know and ignore the rest, so a later version can add fields without
 * breaking an older app; nothing here is required to open something safe (A-13).
 */
export const PushData = z
  .object({
    v: z.number().int().min(1),
    n: z.uuid().optional(),
    code: z
      .string()
      .regex(/^NTF-\d{2}$/)
      .optional(),
    link: z.string().max(200).optional(),
  })
  .passthrough();
export type PushData = z.infer<typeof PushData>;

/** Reads a push's data from any version; returns only safe, known fields. */
export function readPushData(input: unknown): {
  notificationId: string | null;
  code: string | null;
  link: string | null;
} {
  const parsed = PushData.safeParse(input);
  if (!parsed.success) return { notificationId: null, code: null, link: null };
  const link = parsed.data.link;
  return {
    notificationId: parsed.data.n ?? null,
    code: parsed.data.code ?? null,
    // Only a relative path is ever followed (SRS DL-1); anything else opens the centre.
    link: link && /^\/[A-Za-z0-9/_\-[\]]*$/.test(link) && !link.startsWith('//') ? link : null,
  };
}

/**
 * `POST /webhooks/msg91/sms-status` (W4.06): the answer to a delivery report with the right secret.
 * Always 200 once the secret matches, whether or not any row matched (unknown refs are ignored), so
 * the provider never retries a report Tatva has already taken.
 */
export const SmsStatusAck = z.object({ ok: z.literal(true) }).strict();
export type SmsStatusAck = z.infer<typeof SmsStatusAck>;
