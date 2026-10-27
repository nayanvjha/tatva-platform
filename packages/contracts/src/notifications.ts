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

/** One group row of A-19 (C-5, D-P11-06): only `messages` can be turned off. */
export const PreferenceGroup = z
  .object({
    group: z.enum(['messages', 'security', 'account', 'verification', 'safety']),
    channel: z.literal('push'),
    enabled: z.boolean(),
    locked: z.boolean(),
  })
  .strict();
export type PreferenceGroup = z.infer<typeof PreferenceGroup>;

/** `GET /me/notification-preferences` (08 line 845). */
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
  })
  .strict();
export type NotificationPreferences = z.infer<typeof NotificationPreferences>;

export const PreferencesQuery = z
  .object({
    installation_id: z
      .string()
      .regex(/^[A-Za-z0-9_-]{8,64}$/)
      .optional(),
  })
  .strict();
export type PreferencesQuery = z.infer<typeof PreferencesQuery>;

/** `PUT /me/notification-preferences` (08 line 865): push only; locked groups answer 422. */
export const UpdatePreferences = z
  .object({
    groups: z
      .array(z.object({ group: NotificationGroup, enabled: z.boolean() }).strict())
      .min(1)
      .max(8),
  })
  .strict();
export type UpdatePreferences = z.infer<typeof UpdatePreferences>;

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
