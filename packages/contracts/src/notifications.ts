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
